//! End-to-end WebSocket flow against a real Postgres (TEST_DATABASE_URL) and a mock
//! Kratos `/sessions/whoami`. Run with `make test` (starts a throwaway Postgres and runs
//! `--include-ignored`). These tests are `#[ignore]`d so a plain `cargo test` never reports a
//! green run that silently exercised nothing; without TEST_DATABASE_URL they fail loudly.

use std::{
    collections::HashSet,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::Duration,
};

use casper_api::{
    app::{self, AppState},
    config::Config,
    services::engine,
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::TcpListener;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{Message, client::IntoClientRequest},
};
use uuid::Uuid;

const KEY: &str = "test-api-key-0123456789";

struct Harness {
    addr: SocketAddr,
    db_url: String,
    kratos: SocketAddr,
    http: reqwest::Client,
    state: AppState,
    /// extra environment for the API config (e.g. TURN_TIMEOUT_SECS)
    env: Vec<(&'static str, &'static str)>,
    /// session names the mock Kratos treats as revoked
    revoked: Arc<Mutex<HashSet<String>>>,
}

async fn mock_kratos(revoked: Arc<Mutex<HashSet<String>>>) -> SocketAddr {
    use axum::{
        Json, Router,
        extract::State,
        http::{HeaderMap, StatusCode},
        routing::get,
    };
    async fn whoami(
        State(revoked): State<Arc<Mutex<HashSet<String>>>>,
        h: HeaderMap,
    ) -> Result<Json<Value>, StatusCode> {
        let cookie = h.get("cookie").and_then(|v| v.to_str().ok()).unwrap_or("");
        let name = cookie
            .split(';')
            .find_map(|c| c.trim().strip_prefix("ory_kratos_session="))
            .ok_or(StatusCode::UNAUTHORIZED)?;
        if revoked.lock().unwrap().contains(name) {
            return Err(StatusCode::UNAUTHORIZED);
        }
        // Distinct sessions that differ only by case map to distinct identities.
        Ok(Json(json!({
            "active": true,
            "id": Uuid::new_v5(&Uuid::NAMESPACE_OID, format!("session:{name}").as_bytes()),
            "identity": { "id": Uuid::new_v5(&Uuid::NAMESPACE_OID, name.as_bytes()),
                          "traits": { "email": format!("{name}@test.local"), "username": name } }
        })))
    }
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            l,
            Router::new()
                .route("/sessions/whoami", get(whoami))
                .with_state(revoked),
        )
        .await
        .unwrap()
    });
    addr
}

impl Harness {
    async fn new() -> Self {
        Self::with_env(&[]).await
    }

    /// Fails (never skips) without TEST_DATABASE_URL: run these tests through `make test`.
    async fn with_env(env: &[(&'static str, &'static str)]) -> Self {
        let admin = std::env::var("TEST_DATABASE_URL")
            .expect("TEST_DATABASE_URL is required for the ws_flow tests: run `make test`");
        let name = format!("casper_test_{}", Uuid::new_v4().simple());
        let admin_pool = sqlx::PgPool::connect(&admin)
            .await
            .expect("connect admin db");
        sqlx::query(&format!("CREATE DATABASE \"{name}\""))
            .execute(&admin_pool)
            .await
            .unwrap();
        let db_url = format!("{}/{name}", admin.rsplit_once('/').unwrap().0);
        let revoked = Arc::new(Mutex::new(HashSet::new()));
        let kratos = mock_kratos(revoked.clone()).await;
        let mut h = Harness {
            addr: "127.0.0.1:0".parse().unwrap(),
            db_url,
            kratos,
            http: reqwest::Client::new(),
            state: unsafe_placeholder(),
            env: env.to_vec(),
            revoked,
        };
        h.boot().await;
        h
    }

    /// (Re)start the app on the same database: simulates a server restart.
    async fn boot(&mut self) {
        let (k, d) = (format!("http://{}", self.kratos), self.db_url.clone());
        let extra = self.env.clone();
        let cfg = Config::from_lookup(|key| match key {
            _ if extra.iter().any(|(n, _)| *n == key) => extra
                .iter()
                .find(|(n, _)| *n == key)
                .map(|(_, v)| v.to_string()),
            "API_KEY" => Some(KEY.into()),
            "DATABASE_URL" => Some(d.clone()),
            "KRATOS_PUBLIC_URL" => Some(k.clone()),
            "RECONNECT_GRACE_SECS" => Some("1".into()),
            "ABANDON_AFTER_SECS" => Some("3".into()),
            _ => None,
        })
        .unwrap();
        let pool = app::connect_and_migrate(&cfg.database_url).await.unwrap();
        let state = AppState::new(cfg, pool, engine::default_engine());
        app::start_background(&state).await.unwrap();
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        self.addr = l.local_addr().unwrap();
        let router = app::router(state.clone());
        tokio::spawn(async move { axum::serve(l, router).await.unwrap() });
        self.state = state;
    }

    async fn rest(
        &self,
        who: &str,
        method: reqwest::Method,
        path: &str,
        body: Option<Value>,
    ) -> (u16, Value) {
        let mut r = self
            .http
            .request(method, format!("http://{}/api{path}", self.addr))
            .header("X-Api-Key", KEY)
            .header("Cookie", format!("ory_kratos_session={who}"));
        if let Some(b) = body {
            r = r.json(&b);
        }
        let resp = r.send().await.unwrap();
        let s = resp.status().as_u16();
        (s, resp.json().await.unwrap_or(Value::Null))
    }

    /// `POST /api/ws/ticket` as `who`.
    async fn ticket(&self, who: &str) -> String {
        let (st, r) = self
            .rest(who, reqwest::Method::POST, "/ws/ticket", None)
            .await;
        assert_eq!(st, 200, "{r}");
        r["ticket"].as_str().unwrap().to_string()
    }

    /// Open `ws://…/api/ws{query}` with the given session cookie (no API key anywhere).
    async fn try_ws(
        &self,
        query: &str,
        cookie: Option<&str>,
        origin: Option<&str>,
    ) -> Result<WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>, Value> {
        let mut req = format!("ws://{}/api/ws{query}", self.addr)
            .into_client_request()
            .unwrap();
        if let Some(c) = cookie {
            req.headers_mut()
                .insert("Cookie", format!("ory_kratos_session={c}").parse().unwrap());
        }
        if let Some(o) = origin {
            req.headers_mut().insert("Origin", o.parse().unwrap());
        }
        match connect_async(req).await {
            Ok((s, _)) => Ok(s),
            Err(tokio_tungstenite::tungstenite::Error::Http(r)) => {
                let body = r.body().clone().unwrap_or_default();
                let mut v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                v["status"] = r.status().as_u16().into();
                Err(v)
            }
            Err(e) => panic!("ws connect: {e}"),
        }
    }

    async fn ws(&self, who: &str) -> Client {
        let t = self.ticket(who).await;
        let s = self
            .try_ws(&format!("?ticket={t}"), Some(who), None)
            .await
            .expect("ws connect");
        let mut c = Client {
            s,
            seq: 0,
            pending: Default::default(),
        };
        assert_eq!(c.expect("welcome").await["payload"]["protocol"], 1);
        c
    }

    /// Alice creates a room, bob joins by code. Returns room id.
    async fn lobby(&self) -> Uuid {
        let (st, r) = self
            .rest(
                "alice",
                "POST".parse().unwrap(),
                "/rooms",
                Some(json!({"name":"T1","max_players":2})),
            )
            .await;
        assert_eq!(st, 201, "{r}");
        let code = r["room"]["code"].as_str().unwrap().to_string();
        let (st, r2) = self
            .rest(
                "bob",
                "POST".parse().unwrap(),
                "/rooms/join",
                Some(json!({"code": code})),
            )
            .await;
        assert_eq!(st, 200, "{r2}");
        r["room"]["id"].as_str().unwrap().parse().unwrap()
    }
}

fn unsafe_placeholder() -> AppState {
    // Replaced immediately by `boot`; a lazy pool never connects.
    let cfg = Config::from_lookup(|k| match k {
        "API_KEY" => Some(KEY.into()),
        "DATABASE_URL" => Some("postgres://x@127.0.0.1:1/x".into()),
        _ => None,
    })
    .unwrap();
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://x@127.0.0.1:1/x")
        .unwrap();
    AppState::new(cfg, pool, engine::default_engine())
}

struct Client {
    s: WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>,
    seq: u64,
    /// messages skipped while waiting for an ack; `expect_where` looks here first
    pending: std::collections::VecDeque<Value>,
}

impl Client {
    async fn send(&mut self, kind: &str, payload: Value) -> u64 {
        self.seq += 1;
        let m = json!({"v":1,"type":kind,"seq":self.seq,"payload":payload});
        self.s
            .send(Message::Text(m.to_string().into()))
            .await
            .unwrap();
        self.seq
    }

    async fn expect_where(&mut self, kind: &str, pred: impl Fn(&Value) -> bool) -> Value {
        if let Some(i) = self
            .pending
            .iter()
            .position(|v| v["type"] == kind && pred(&v["payload"]))
        {
            return self.pending.remove(i).unwrap();
        }
        let fut = async {
            loop {
                match self.s.next().await {
                    Some(Ok(Message::Text(t))) => {
                        let v: Value = serde_json::from_str(t.as_str()).unwrap();
                        if v["type"] == kind && pred(&v["payload"]) {
                            return v;
                        }
                    }
                    Some(Ok(_)) => {}
                    other => panic!("socket ended while waiting for {kind}: {other:?}"),
                }
            }
        };
        tokio::time::timeout(Duration::from_secs(8), fut)
            .await
            .unwrap_or_else(|_| panic!("timeout waiting for {kind}"))
    }

    async fn expect(&mut self, kind: &str) -> Value {
        self.expect_where(kind, |_| true).await
    }

    async fn resume(&mut self, room: Uuid, last_seq: Option<u64>, last_chat: Option<i64>) -> Value {
        self.send(
            "room.resume",
            json!({"room_id": room, "last_seq": last_seq, "last_chat_id": last_chat}),
        )
        .await;
        self.expect("room.snapshot").await
    }

    async fn act(&mut self, id: Uuid, action: Value) -> Value {
        let seq = self
            .send("game.action", json!({"action_id": id, "action": action}))
            .await;
        // either ack or error with our reply_to
        loop {
            let m = self.next_json().await;
            if (m["type"] == "ack" || m["type"] == "error") && m["payload"]["reply_to"] == seq {
                return m;
            }
            self.pending.push_back(m);
        }
    }

    /// Like `send`, but tolerates the server having closed the socket meanwhile.
    async fn send_lossy(&mut self, kind: &str, payload: Value) {
        self.seq += 1;
        let m = json!({"v":1,"type":kind,"seq":self.seq,"payload":payload});
        let _ = self.s.send(Message::Text(m.to_string().into())).await;
    }

    /// The ack/error answering request `seq`.
    async fn reply(&mut self, seq: u64) -> Value {
        loop {
            let m = self.next_json().await;
            if (m["type"] == "ack" || m["type"] == "error") && m["payload"]["reply_to"] == seq {
                return m;
            }
            self.pending.push_back(m);
        }
    }

    /// Wait for the server to close the socket; returns the close code.
    async fn expect_close(&mut self) -> Option<u16> {
        let fut = async {
            loop {
                match self.s.next().await {
                    Some(Ok(Message::Close(Some(f)))) => return Some(u16::from(f.code)),
                    Some(Ok(Message::Close(None))) | None | Some(Err(_)) => return None,
                    Some(Ok(_)) => {}
                }
            }
        };
        tokio::time::timeout(Duration::from_secs(8), fut)
            .await
            .expect("socket was not closed")
    }

    async fn next_json(&mut self) -> Value {
        loop {
            match tokio::time::timeout(Duration::from_secs(8), self.s.next())
                .await
                .expect("timeout")
            {
                Some(Ok(Message::Text(t))) => return serde_json::from_str(t.as_str()).unwrap(),
                Some(Ok(_)) => {}
                other => panic!("socket ended: {other:?}"),
            }
        }
    }

    async fn close(mut self) {
        let _ = self.s.close(None).await;
    }
}

fn take3() -> Value {
    json!({"type":"take_three_different","colors":["white","blue","green"]})
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn rest_guards_and_validation() {
    let h = Harness::new().await;
    // no api key -> 401 invalid_api_key; health is exempt
    let r = h
        .http
        .get(format!("http://{}/api/me", h.addr))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 401);
    assert_eq!(
        r.json::<Value>().await.unwrap()["error"]["code"],
        "invalid_api_key"
    );
    let r = h
        .http
        .get(format!("http://{}/api/health", h.addr))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    // api key but no session -> 401 not_authenticated
    let r = h
        .http
        .get(format!("http://{}/api/me", h.addr))
        .header("X-Api-Key", KEY)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 401);
    assert_eq!(
        r.json::<Value>().await.unwrap()["error"]["code"],
        "not_authenticated"
    );
    // ok
    let (st, me) = h.rest("alice", "GET".parse().unwrap(), "/me", None).await;
    assert_eq!(
        (st, me["profile"]["username"].as_str()),
        (200, Some("alice"))
    );
    // validation
    let (st, e) = h
        .rest(
            "alice",
            "POST".parse().unwrap(),
            "/rooms",
            Some(json!({"name":"","max_players":9})),
        )
        .await;
    assert_eq!(st, 422);
    assert!(e["error"]["details"]["max_players"].is_array());
    // cannot start alone, only host starts, joining twice is idempotent, one room per user
    let (_, r) = h
        .rest(
            "alice",
            "POST".parse().unwrap(),
            "/rooms",
            Some(json!({"name":"Solo","max_players":3})),
        )
        .await;
    let id = r["room"]["id"].as_str().unwrap().to_string();
    let (st, e) = h
        .rest(
            "alice",
            "POST".parse().unwrap(),
            &format!("/rooms/{id}/start"),
            None,
        )
        .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (409, Some("not_enough_players"))
    );
    let (st, _) = h
        .rest(
            "alice",
            "POST".parse().unwrap(),
            "/rooms",
            Some(json!({"name":"Again"})),
        )
        .await;
    assert_eq!(st, 409);
    let (st, e) = h
        .rest(
            "bob",
            "POST".parse().unwrap(),
            &format!("/rooms/{id}/start"),
            None,
        )
        .await;
    assert_eq!((st, e["error"]["code"].as_str()), (403, Some("not_host")));
    let (st, _) = h
        .rest(
            "bob",
            "POST".parse().unwrap(),
            &format!("/rooms/{id}/join"),
            None,
        )
        .await;
    assert_eq!(st, 200);
    let (st, _) = h
        .rest(
            "bob",
            "POST".parse().unwrap(),
            &format!("/rooms/{id}/join"),
            None,
        )
        .await;
    assert_eq!(st, 200);
    let (st, e) = h
        .rest(
            "bob",
            "POST".parse().unwrap(),
            &format!("/rooms/{id}/start"),
            None,
        )
        .await;
    assert_eq!((st, e["error"]["code"].as_str()), (403, Some("not_host")));
    let (_, l) = h
        .rest("carol", "GET".parse().unwrap(), "/rooms", None)
        .await;
    assert_eq!(l["rooms"][0]["player_count"], 2);
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn two_clients_play_disconnect_reconnect_and_resume() {
    let mut h = Harness::new().await;
    let room = h.lobby().await;
    let mut a = h.ws("alice").await;
    let mut b = h.ws("bob").await;
    let snap_a = a.resume(room, None, None).await;
    assert!(snap_a["payload"]["game"].is_null());
    let snap_b = b.resume(room, None, None).await;
    assert_eq!(
        snap_b["payload"]["room"]["members"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    // start (host, via REST) -> both get a personalised game.state
    let (st, _) = h
        .rest(
            "alice",
            "POST".parse().unwrap(),
            &format!("/rooms/{room}/start"),
            None,
        )
        .await;
    assert_eq!(st, 200);
    let ga = a
        .expect_where("game.state", |p| p["reason"] == "started")
        .await;
    let gb = b
        .expect_where("game.state", |p| p["reason"] == "started")
        .await;
    assert_eq!(ga["payload"]["you_seat"], 0);
    assert_eq!(gb["payload"]["you_seat"], 1);
    assert!(
        gb["payload"]["view"].get("decks").is_none(),
        "hidden info must not leak"
    );
    assert_eq!(ga["seq"], gb["seq"], "same room seq for all recipients");

    // action + idempotent retry
    let aid = Uuid::new_v4();
    let ack = a.act(aid, take3()).await;
    assert_eq!(ack["payload"]["status"], "applied");
    assert_eq!(ack["payload"]["version"], 1);
    let gs = b
        .expect_where("game.state", |p| p["reason"] == "action")
        .await;
    assert_eq!(gs["payload"]["turn_seat"], 1);
    let dup = a.act(aid, take3()).await;
    assert_eq!(dup["payload"]["status"], "duplicate");
    assert_eq!(dup["payload"]["version"], 1);
    let wrong = a.act(Uuid::new_v4(), take3()).await;
    assert_eq!(wrong["payload"]["code"], "not_your_turn");

    // chat
    b.send(
        "chat.send",
        json!({"client_msg_id": Uuid::new_v4(), "body": "hello"}),
    )
    .await;
    let m = a.expect("chat.message").await;
    let last_chat = m["payload"]["message"]["id"].as_i64().unwrap();
    let last_seq = b.expect("chat.message").await["seq"].as_u64().unwrap();

    // bob drops: alice sees presence; chat continues while he is away
    b.close().await;
    let p = a
        .expect_where("presence", |p| p["state"] == "disconnected")
        .await;
    assert_eq!(p["payload"]["grace_ms"], 1000);
    a.send("chat.send", json!({"body": "you there?"})).await;
    a.expect("chat.message").await;

    // bob reconnects inside the grace period and resumes
    let mut b2 = h.ws("bob").await;
    let snap = b2.resume(room, Some(last_seq), Some(last_chat)).await;
    let chat = snap["payload"]["chat"].as_array().unwrap();
    assert_eq!(chat.len(), 1, "only the missed message is replayed");
    assert_eq!(chat[0]["body"], "you there?");
    assert_eq!(snap["payload"]["game"]["version"], 1);
    assert_eq!(snap["payload"]["game"]["turn_seat"], 1);
    assert_eq!(snap["payload"]["game"]["you_seat"], 1);
    a.expect_where("presence", |p| p["state"] == "connected")
        .await;
    tokio::time::sleep(Duration::from_millis(1500)).await; // grace would have expired
    let detail = h.state.rooms.detail(room).await.unwrap().unwrap();
    assert!(
        detail.members.iter().all(|m| m.presence == "present"),
        "reconnect cancelled the away timer"
    );

    // bob can now act; retrying the same id after a reconnect is a duplicate
    let bid = Uuid::new_v4();
    assert_eq!(b2.act(bid, take3()).await["payload"]["status"], "applied");
    assert_eq!(b2.act(bid, take3()).await["payload"]["status"], "duplicate");

    // server restart: state comes back from Postgres
    a.close().await;
    b2.close().await;
    h.boot().await;
    let mut a3 = h.ws("alice").await;
    let snap = a3.resume(room, None, None).await;
    assert_eq!(snap["payload"]["game"]["version"], 2);
    assert_eq!(snap["payload"]["game"]["turn_seat"], 0);
    assert_eq!(snap["payload"]["chat"].as_array().unwrap().len(), 2);
    let (_, g) = h
        .rest(
            "alice",
            "GET".parse().unwrap(),
            &format!("/rooms/{room}/game"),
            None,
        )
        .await;
    assert_eq!(g["game"]["version"], 2);
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn absent_player_is_auto_played_then_forfeits() {
    let h = Harness::new().await;
    let room = h.lobby().await;
    let mut a = h.ws("alice").await;
    let mut b = h.ws("bob").await;
    a.resume(room, None, None).await;
    b.resume(room, None, None).await;
    h.rest(
        "alice",
        "POST".parse().unwrap(),
        &format!("/rooms/{room}/start"),
        None,
    )
    .await;
    a.expect_where("game.state", |p| p["reason"] == "started")
        .await;

    b.close().await; // bob vanishes and never returns
    a.expect_where("presence", |p| p["state"] == "away").await; // after 1s grace

    // alice moves; bob's turn is auto-played so the game does not stall
    assert_eq!(
        a.act(Uuid::new_v4(), take3()).await["payload"]["status"],
        "applied"
    );
    let s = a
        .expect_where("game.state", |p| p["reason"] == "auto_skip")
        .await;
    assert_eq!(s["payload"]["turn_seat"], 0, "turn returned to alice");
    assert_eq!(
        s["payload"]["view"]["players"][1]["tokens"]["white"], 0,
        "the skip did not take tokens for bob"
    );

    // after the abandon window bob forfeits and alice wins
    let end = a
        .expect_where("game.state", |p| p["reason"] == "forfeit")
        .await;
    assert_eq!(end["payload"]["status"], "finished");
    let (_, me) = h.rest("alice", "GET".parse().unwrap(), "/me", None).await;
    assert_eq!(end["payload"]["winners"][0], me["profile"]["id"]);
    let (_, r) = h
        .rest(
            "alice",
            "GET".parse().unwrap(),
            &format!("/rooms/{room}"),
            None,
        )
        .await;
    assert_eq!(r["room"]["status"], "finished");
}

/// Started 2-player game with both players resumed; alice has the first turn.
async fn started(h: &Harness) -> (Uuid, Client, Client) {
    let room = h.lobby().await;
    let mut a = h.ws("alice").await;
    let mut b = h.ws("bob").await;
    a.resume(room, None, None).await;
    b.resume(room, None, None).await;
    let (st, _) = h
        .rest(
            "alice",
            "POST".parse().unwrap(),
            &format!("/rooms/{room}/start"),
            None,
        )
        .await;
    assert_eq!(st, 200);
    a.expect_where("game.state", |p| p["reason"] == "started")
        .await;
    b.expect_where("game.state", |p| p["reason"] == "started")
        .await;
    (room, a, b)
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn non_members_cannot_resume_read_or_chat() {
    let h = Harness::new().await;
    let (room, a, b) = started(&h).await;
    let mut c = h.ws("carol").await;

    let seq = c.send("room.resume", json!({"room_id": room})).await;
    assert_eq!(c.reply(seq).await["payload"]["code"], "not_a_member");
    // never attached to the room, so room-scoped messages are refused too
    let seq = c.send("chat.send", json!({"body": "let me in"})).await;
    assert_eq!(c.reply(seq).await["payload"]["code"], "not_in_room");
    let seq = c
        .send(
            "game.action",
            json!({"action_id": Uuid::new_v4(), "action": take3()}),
        )
        .await;
    assert_eq!(c.reply(seq).await["payload"]["code"], "not_in_room");

    for (method, path) in [
        ("GET", format!("/rooms/{room}/game")),
        ("GET", format!("/rooms/{room}/chat")),
        ("POST", format!("/rooms/{room}/resign")),
    ] {
        let (st, e) = h.rest("carol", method.parse().unwrap(), &path, None).await;
        assert_eq!(
            (st, e["error"]["code"].as_str()),
            (403, Some("not_a_member")),
            "{method} {path}"
        );
    }
    // the game itself is untouched
    let (_, g) = h
        .rest(
            "alice",
            "GET".parse().unwrap(),
            &format!("/rooms/{room}/game"),
            None,
        )
        .await;
    assert_eq!(g["game"]["version"], 0);
    a.close().await;
    b.close().await;
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn blind_reserve_hides_the_card_and_the_seed_from_the_opponent() {
    let h = Harness::new().await;
    let (room, mut a, mut b) = started(&h).await;
    let ack = a
        .act(Uuid::new_v4(), json!({"type":"reserve_deck","tier":1}))
        .await;
    assert_eq!(ack["payload"]["status"], "applied", "{ack}");

    let mine = a
        .expect_where("game.state", |p| p["reason"] == "action")
        .await;
    let theirs = b
        .expect_where("game.state", |p| p["reason"] == "action")
        .await;
    let (mine, theirs) = (&mine["payload"], &theirs["payload"]);
    let ev = |p: &Value| {
        p["events"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["type"] == "reserved")
            .cloned()
            .expect("reserved event")
    };
    assert!(ev(mine)["card"].is_u64(), "the reserver sees the card");
    assert!(ev(theirs)["card"].is_null(), "event card hidden: {theirs}");
    assert_eq!(theirs["view"]["players"][0]["reserved"][0]["tier"], 1);
    assert!(theirs["view"]["players"][0]["reserved"][0]["card"].is_null());
    assert!(mine["view"]["players"][0]["reserved"][0]["card"].is_object());
    for (who, p) in [("reserver", mine), ("opponent", theirs)] {
        assert!(
            !p.to_string().contains("seed"),
            "{who} payload leaks the seed: {p}"
        );
        assert!(p["view"].get("decks").is_none());
        assert_eq!(p["view"]["config"]["player_count"], 2);
    }
    // the REST/resume snapshot is filtered the same way
    let snap = b.resume(room, None, None).await;
    let g = &snap["payload"]["game"];
    assert!(g["view"]["players"][0]["reserved"][0]["card"].is_null());
    assert!(!snap["payload"].to_string().contains("seed"));
    let (_, g) = h
        .rest(
            "bob",
            "GET".parse().unwrap(),
            &format!("/rooms/{room}/game"),
            None,
        )
        .await;
    assert!(!g.to_string().contains("seed"));
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn concurrent_actions_from_one_seat_apply_exactly_once() {
    let h = Harness::new().await;
    let (room, mut a, b) = started(&h).await;
    let mut a2 = h.ws("alice").await; // a second tab of the same player
    a2.resume(room, None, None).await;
    let (r1, r2) = tokio::join!(
        a.act(Uuid::new_v4(), take3()),
        a2.act(Uuid::new_v4(), take3())
    );
    let statuses: Vec<_> = [&r1, &r2]
        .iter()
        .map(|r| {
            r["payload"]["status"]
                .as_str()
                .or(r["payload"]["code"].as_str())
                .unwrap()
                .to_string()
        })
        .collect();
    assert_eq!(
        statuses.iter().filter(|s| *s == "applied").count(),
        1,
        "{statuses:?}"
    );
    assert_eq!(
        statuses.iter().filter(|s| *s == "not_your_turn").count(),
        1,
        "{statuses:?}"
    );
    let (_, g) = h
        .rest(
            "alice",
            "GET".parse().unwrap(),
            &format!("/rooms/{room}/game"),
            None,
        )
        .await;
    assert_eq!(g["game"]["version"], 1);
    a.close().await;
    a2.close().await;
    b.close().await;
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn chat_send_is_validated_over_ws() {
    let h = Harness::new().await;
    let (_room, mut a, mut b) = started(&h).await;
    // (5 messages = the chat burst; control characters are covered by the validator unit tests)
    for (case, body, code) in [
        ("empty", json!({"body": "   "}), "validation_failed"),
        (
            "too long",
            json!({"body": "x".repeat(501)}),
            "validation_failed",
        ),
        (
            "bad id",
            json!({"body": "hi", "client_msg_id": "nope"}),
            "bad_payload",
        ),
        ("wrong type", json!({"body": 5}), "bad_payload"),
    ] {
        let seq = a.send("chat.send", body).await;
        let r = a.reply(seq).await;
        assert_eq!(r["type"], "error", "{case}: {r}");
        assert_eq!(r["payload"]["code"], code, "{case}: {r}");
    }
    // nothing was broadcast; a valid message goes through and is trimmed
    let seq = a.send("chat.send", json!({"body": "  hello  "})).await;
    assert_eq!(a.reply(seq).await["type"], "ack");
    let m = b.expect("chat.message").await;
    assert_eq!(m["payload"]["message"]["body"], "hello");
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn flooding_a_socket_closes_it_with_1008() {
    let h = Harness::new().await;
    let mut c = h.ws("alice").await;
    for i in 0..60 {
        c.send_lossy("ping", json!({ "t": i })).await;
    }
    assert_eq!(c.expect_close().await, Some(1008));

    // chat has a stricter bucket (burst 5, 1/s) than messages overall
    let room = h.lobby().await;
    let mut b = h.ws("bob").await;
    b.resume(room, None, None).await;
    for i in 0..8 {
        b.send_lossy("chat.send", json!({ "body": format!("spam {i}") }))
            .await;
    }
    assert_eq!(b.expect_close().await, Some(1008));
    // a well-behaved client is not affected
    let mut ok = h.ws("alice").await;
    ok.resume(room, None, None).await;
    let seq = ok.send("chat.send", json!({"body": "hi"})).await;
    assert_eq!(ok.reply(seq).await["type"], "ack");
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn idle_connected_player_is_skipped_after_the_turn_timeout() {
    let h = Harness::with_env(&[("TURN_TIMEOUT_SECS", "1")]).await;
    let (_room, mut a, mut b) = started(&h).await;
    // alice (seat 0) is connected but never moves
    let s = b
        .expect_where("game.state", |p| p["reason"] == "timeout_skip")
        .await;
    assert_eq!(s["payload"]["actor_seat"], 0);
    assert_eq!(s["payload"]["turn_seat"], 1);
    let me = &s["payload"]["view"]["players"][0]["tokens"];
    assert_eq!(me["white"], 0, "a skip never touches tokens");
    // bob moves in time; the timer for his turn is superseded by his action
    assert_eq!(
        b.act(Uuid::new_v4(), take3()).await["payload"]["status"],
        "applied"
    );
    a.expect_where("game.state", |p| p["reason"] == "action")
        .await;
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn revoked_kratos_session_is_dropped_on_resume() {
    let h = Harness::new().await;
    let room = h.lobby().await;
    let mut a = h.ws("alice").await;
    a.resume(room, None, None).await;
    h.revoked.lock().unwrap().insert("alice".into());
    let seq = a.send("room.resume", json!({"room_id": room})).await;
    assert_eq!(a.reply(seq).await["payload"]["code"], "session_invalid");
    assert_eq!(a.expect_close().await, Some(1008));
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn one_room_per_user_holds_under_concurrency_and_names_may_collide() {
    let h = Harness::new().await;
    let post = |n: &'static str| {
        h.rest(
            "racer",
            "POST".parse().unwrap(),
            "/rooms",
            Some(json!({"name": n, "max_players": 2})),
        )
    };
    let (r1, r2, r3) = tokio::join!(post("a"), post("b"), post("c"));
    let codes: Vec<u16> = vec![r1.0, r2.0, r3.0];
    assert_eq!(codes.iter().filter(|c| **c == 201).count(), 1, "{codes:?}");
    assert_eq!(codes.iter().filter(|c| **c == 409).count(), 2, "{codes:?}");

    // usernames that differ only by case must not break login
    let (st, a) = h.rest("casey", "GET".parse().unwrap(), "/me", None).await;
    assert_eq!(st, 200);
    let (st, b) = h.rest("CASEY", "GET".parse().unwrap(), "/me", None).await;
    assert_eq!(st, 200, "{b}");
    assert_ne!(a["profile"]["id"], b["profile"]["id"]);
    assert_ne!(
        a["profile"]["username"].as_str().unwrap().to_lowercase(),
        b["profile"]["username"].as_str().unwrap().to_lowercase()
    );
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn ws_ticket_issuance_requires_api_key_and_session() {
    let h = Harness::new().await;
    let url = format!("http://{}/api/ws/ticket", h.addr);
    // no key -> invalid_api_key
    let r = h
        .http
        .post(&url)
        .header("Cookie", "ory_kratos_session=alice")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 401);
    assert_eq!(
        r.json::<Value>().await.unwrap()["error"]["code"],
        "invalid_api_key"
    );
    // key but no session -> not_authenticated
    let r = h
        .http
        .post(&url)
        .header("X-Api-Key", KEY)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 401);
    assert_eq!(
        r.json::<Value>().await.unwrap()["error"]["code"],
        "not_authenticated"
    );
    // revoked session -> session_invalid
    h.revoked.lock().unwrap().insert("alice".into());
    let (st, r) = h
        .rest("alice", reqwest::Method::POST, "/ws/ticket", None)
        .await;
    assert_eq!(
        (st, r["error"]["code"].as_str()),
        (401, Some("session_invalid"))
    );
    // a good one
    let (st, r) = h
        .rest("bob", reqwest::Method::POST, "/ws/ticket", None)
        .await;
    assert_eq!(st, 200);
    assert_eq!(r["expires_in"], 30);
    assert!(r["ticket"].as_str().unwrap().len() >= 32);
    // GET is not a ticket endpoint
    let (st, _) = h
        .rest("bob", reqwest::Method::GET, "/ws/ticket", None)
        .await;
    assert_eq!(st, 405);
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn ws_upgrade_rejects_missing_reused_foreign_and_api_key_query() {
    let h = Harness::new().await;
    // no ticket at all
    let e = h.try_ws("", Some("alice"), None).await.unwrap_err();
    assert_eq!(
        (e["status"].as_u64(), e["error"]["code"].as_str()),
        (Some(401), Some("invalid_ticket"))
    );
    // the old ?api_key= form is not accepted any more (not even with a valid session)
    let e = h
        .try_ws(&format!("?api_key={KEY}"), Some("alice"), None)
        .await
        .unwrap_err();
    assert_eq!(e["error"]["code"], "invalid_ticket");
    // garbage ticket
    let e = h
        .try_ws("?ticket=deadbeef", Some("alice"), None)
        .await
        .unwrap_err();
    assert_eq!(e["error"]["code"], "invalid_ticket");
    // single use: the second attempt with the same ticket fails
    let t = h.ticket("alice").await;
    let mut ok = h
        .try_ws(&format!("?ticket={t}"), Some("alice"), None)
        .await
        .unwrap();
    assert!(ok.next().await.is_some(), "welcome");
    let e = h
        .try_ws(&format!("?ticket={t}"), Some("alice"), None)
        .await
        .unwrap_err();
    assert_eq!(e["error"]["code"], "invalid_ticket");
    // foreign: alice's ticket presented with bob's session, then it is burned for alice too
    let t = h.ticket("alice").await;
    let e = h
        .try_ws(&format!("?ticket={t}"), Some("bob"), None)
        .await
        .unwrap_err();
    assert_eq!(e["error"]["code"], "invalid_ticket");
    let e = h
        .try_ws(&format!("?ticket={t}"), Some("alice"), None)
        .await
        .unwrap_err();
    assert_eq!(e["error"]["code"], "invalid_ticket");
    // valid ticket but no session cookie on the upgrade
    let t = h.ticket("alice").await;
    let e = h
        .try_ws(&format!("?ticket={t}"), None, None)
        .await
        .unwrap_err();
    assert_eq!(e["status"], 401);
    // session revoked between ticket and upgrade
    let t = h.ticket("carol").await;
    h.revoked.lock().unwrap().insert("carol".into());
    let e = h
        .try_ws(&format!("?ticket={t}"), Some("carol"), None)
        .await
        .unwrap_err();
    assert_eq!(e["error"]["code"], "session_invalid");
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn ws_ticket_expires_and_origin_is_still_checked() {
    let h = Harness::new().await;
    // expired
    let id = Uuid::new_v5(&Uuid::NAMESPACE_OID, b"alice");
    let t = h
        .state
        .tickets
        .issue_with_ttl(id, None, Duration::from_millis(50))
        .unwrap();
    tokio::time::sleep(Duration::from_millis(120)).await;
    let e = h
        .try_ws(&format!("?ticket={t}"), Some("alice"), None)
        .await
        .unwrap_err();
    assert_eq!(e["error"]["code"], "invalid_ticket");

    let h = Harness::with_env(&[("ALLOWED_ORIGINS", "http://good.example")]).await;
    let t = h.ticket("alice").await;
    let e = h
        .try_ws(
            &format!("?ticket={t}"),
            Some("alice"),
            Some("http://evil.example"),
        )
        .await
        .unwrap_err();
    assert_eq!(
        (e["status"].as_u64(), e["error"]["code"].as_str()),
        (Some(403), Some("origin_not_allowed"))
    );
    let t = h.ticket("alice").await;
    h.try_ws(
        &format!("?ticket={t}"),
        Some("alice"),
        Some("http://good.example"),
    )
    .await
    .expect("allowed origin");
}

async fn kick(h: &Harness, room: Uuid, who: &str, target: &str) -> (u16, Value) {
    h.rest(
        who,
        "DELETE".parse().unwrap(),
        &format!("/rooms/{room}/members/{target}"),
        None,
    )
    .await
}

fn post() -> reqwest::Method {
    "POST".parse().unwrap()
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn private_rooms_are_unlisted_and_use_long_codes() {
    let h = Harness::new().await;
    let (st, r) = h
        .rest(
            "alice",
            post(),
            "/rooms",
            Some(json!({"name":"Secret","max_players":2,"private":true})),
        )
        .await;
    assert_eq!(st, 201, "{r}");
    assert_eq!(r["room"]["is_private"], true);
    let code = r["room"]["code"].as_str().unwrap().to_string();
    assert_eq!(code.len(), 10);
    let id = r["room"]["id"].as_str().unwrap().to_string();
    // not in the REST list, not in the lobby snapshot
    let (_, l) = h
        .rest("carol", "GET".parse().unwrap(), "/rooms", None)
        .await;
    assert_eq!(l["rooms"].as_array().unwrap().len(), 0, "{l}");
    let mut c = h.ws("carol").await;
    c.send("lobby.subscribe", json!({})).await;
    let snap = c.expect("lobby.snapshot").await;
    assert_eq!(snap["payload"]["rooms"].as_array().unwrap().len(), 0);
    // a public room still shows up (and live upserts reach the lobby), private ones never do
    let (_, p) = h
        .rest(
            "dave",
            post(),
            "/rooms",
            Some(json!({"name":"Open","max_players":2})),
        )
        .await;
    assert_eq!(p["room"]["is_private"], false);
    assert_eq!(p["room"]["code"].as_str().unwrap().len(), 6);
    c.expect("lobby.room_upsert").await;
    let (_, l) = h
        .rest("carol", "GET".parse().unwrap(), "/rooms", None)
        .await;
    assert_eq!(l["rooms"].as_array().unwrap().len(), 1);
    assert_eq!(l["rooms"][0]["name"], "Open");
    // the invite (code or link) still joins
    let (st, j) = h
        .rest("bob", post(), "/rooms/join", Some(json!({"code": code})))
        .await;
    assert_eq!((st, j["room"]["id"].as_str()), (200, Some(id.as_str())));
    // a wrong guess finds nothing
    let (st, _) = h
        .rest(
            "carol",
            post(),
            "/rooms/join",
            Some(json!({"code": "ZZZZZZZZZZ"})),
        )
        .await;
    assert_eq!(st, 404);
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn host_kicks_a_player_who_is_closed_banned_and_seat_freed() {
    let h = Harness::new().await;
    let room = h.lobby().await; // alice hosts, bob joined (2 players)
    let mut a = h.ws("alice").await;
    let mut b = h.ws("bob").await;
    a.resume(room, None, None).await;
    b.resume(room, None, None).await;
    let bob_id = h
        .state
        .rooms
        .detail(room)
        .await
        .unwrap()
        .unwrap()
        .members
        .iter()
        .find(|m| m.username == "bob")
        .unwrap()
        .user_id
        .to_string();
    let alice_id = h
        .state
        .rooms
        .detail(room)
        .await
        .unwrap()
        .unwrap()
        .room
        .host_id
        .to_string();

    // authorization: a non-host cannot kick, the host cannot kick themself
    let (st, e) = kick(&h, room, "bob", &alice_id).await;
    assert_eq!((st, e["error"]["code"].as_str()), (403, Some("not_host")));
    let (st, e) = kick(&h, room, "alice", &alice_id).await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (400, Some("cannot_kick_self"))
    );
    // a stranger is not even a member
    let (st, e) = kick(&h, room, "carol", &bob_id).await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (403, Some("not_a_member"))
    );

    // the kick
    let (st, r) = kick(&h, room, "alice", &bob_id).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["room"]["members"].as_array().unwrap().len(), 1);
    let kicked = b.expect("room.kicked").await;
    assert_eq!(kicked["payload"]["reason"], "kicked_by_host");
    assert_eq!(b.expect_close().await, Some(4003));
    // everyone else sees the freed seat
    let upd = a
        .expect_where("room.updated", |p| {
            p["room"]["members"]
                .as_array()
                .is_some_and(|m| m.len() == 1)
        })
        .await;
    assert_eq!(upd["payload"]["room"]["members"][0]["username"], "alice");

    // bob cannot come back by id, code, or socket
    let (st, e) = h
        .rest("bob", post(), &format!("/rooms/{room}/join"), None)
        .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (403, Some("kicked_from_room"))
    );
    let code = h.state.rooms.detail(room).await.unwrap().unwrap().room.code;
    let (st, e) = h
        .rest("bob", post(), "/rooms/join", Some(json!({"code": code})))
        .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (403, Some("kicked_from_room"))
    );
    let mut b2 = h.ws("bob").await;
    b2.send("room.resume", json!({"room_id": room})).await;
    let err = b2.expect("error").await;
    assert_eq!(err["payload"]["code"], "kicked_from_room");
    // a stranger kicking a non-member target gets the distinct target code
    let (st, e) = kick(&h, room, "alice", &bob_id).await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (404, Some("target_not_member"))
    );
    // another player can take the seat; bob is free to join other rooms
    let (st, _) = h
        .rest("carol", post(), &format!("/rooms/{room}/join"), None)
        .await;
    assert_eq!(st, 200);
    let (st, _) = h
        .rest(
            "bob",
            post(),
            "/rooms",
            Some(json!({"name":"Mine","max_players":2})),
        )
        .await;
    assert_eq!(st, 201);
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn kicking_is_refused_once_the_game_runs_and_host_leave_passes_the_role() {
    let h = Harness::new().await;
    let room = h.lobby().await;
    let bob = h.state.rooms.detail(room).await.unwrap().unwrap().members[1]
        .user_id
        .to_string();
    let (st, _) = h
        .rest("alice", post(), &format!("/rooms/{room}/start"), None)
        .await;
    assert_eq!(st, 200);
    let (st, e) = h
        .rest(
            "alice",
            "DELETE".parse().unwrap(),
            &format!("/rooms/{room}/members/{bob}"),
            None,
        )
        .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (409, Some("game_in_progress"))
    );

    // host leaves a waiting room: the next player becomes host
    let h2 = Harness::new().await;
    let room = h2.lobby().await;
    let (st, _) = h2
        .rest("alice", post(), &format!("/rooms/{room}/leave"), None)
        .await;
    assert_eq!(st, 200);
    let d = h2.state.rooms.detail(room).await.unwrap().unwrap();
    assert_eq!(d.members.len(), 1);
    assert_eq!(d.room.host_id, d.members[0].user_id);
}

/// Reads the socket until it ends or `stop` matches; returns every message seen.
async fn drain_until(c: &mut Client, stop: impl Fn(&Value) -> bool) -> Vec<Value> {
    let mut seen = vec![];
    while let Ok(Some(Ok(Message::Text(t)))) =
        tokio::time::timeout(Duration::from_secs(8), c.s.next()).await
    {
        let v: Value = serde_json::from_str(t.as_str()).unwrap();
        let done = stop(&v);
        seen.push(v);
        if done {
            break;
        }
    }
    seen
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn lobby_hears_nothing_about_private_rooms_and_uuid_alone_cannot_join_one() {
    let h = Harness::new().await;
    let mut lobby = h.ws("carol").await;
    lobby.send("lobby.subscribe", json!({})).await;
    lobby.expect("lobby.snapshot").await;

    let (st, r) = h
        .rest(
            "alice",
            post(),
            "/rooms",
            Some(json!({"name":"Hush","max_players":3,"private":true})),
        )
        .await;
    assert_eq!(st, 201, "{r}");
    let id = r["room"]["id"].as_str().unwrap().to_string();
    let code = r["room"]["code"].as_str().unwrap().to_string();
    let join = |who: &'static str| {
        let (h, code) = (&h, code.clone());
        async move {
            h.rest(who, post(), "/rooms/join", Some(json!({"code": code})))
                .await
        }
    };
    // the UUID alone is not an invitation
    let (st, e) = h
        .rest("dave", post(), &format!("/rooms/{id}/join"), None)
        .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (404, Some("room_not_found"))
    );
    assert_eq!(join("bob").await.0, 200);
    assert_eq!(join("dave").await.0, 200);
    // members re-joining by id is still idempotent
    let (st, _) = h
        .rest("bob", post(), &format!("/rooms/{id}/join"), None)
        .await;
    assert_eq!(st, 200);
    // kick, leave, then a started private room, then deletion
    let bob = h
        .state
        .rooms
        .detail(id.parse().unwrap())
        .await
        .unwrap()
        .unwrap()
        .members
        .iter()
        .find(|m| m.username == "bob")
        .unwrap()
        .user_id
        .to_string();
    assert_eq!(kick(&h, id.parse().unwrap(), "alice", &bob).await.0, 200);
    let (st, e) = h
        .rest("bob", post(), &format!("/rooms/{id}/join"), None)
        .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (404, Some("room_not_found"))
    );
    let (st, _) = h
        .rest("dave", post(), &format!("/rooms/{id}/leave"), None)
        .await;
    assert_eq!(st, 200);
    assert_eq!(join("bob").await.0, 403); // still banned
    assert_eq!(join("dave").await.0, 200);
    assert_eq!(
        h.rest("alice", post(), &format!("/rooms/{id}/start"), None)
            .await
            .0,
        200
    );
    // second private room: everybody leaves -> deleted
    let (_, r2) = h
        .rest(
            "erin",
            post(),
            "/rooms",
            Some(json!({"name":"Gone","max_players":2,"private":true})),
        )
        .await;
    let id2 = r2["room"]["id"].as_str().unwrap().to_string();
    assert_eq!(
        h.rest("erin", post(), &format!("/rooms/{id2}/leave"), None)
            .await
            .0,
        200
    );
    // a public room closes the sequence: it is the first (and only) lobby message
    let (_, p) = h
        .rest(
            "frank",
            post(),
            "/rooms",
            Some(json!({"name":"Open","max_players":2})),
        )
        .await;
    let pid = p["room"]["id"].as_str().unwrap().to_string();
    let seen = drain_until(&mut lobby, |m| m["payload"]["room"]["id"] == pid).await;
    assert_eq!(seen.len(), 1, "unexpected lobby traffic: {seen:?}");
    assert_eq!(seen[0]["type"], "lobby.room_upsert");
    let all = serde_json::to_string(&seen).unwrap();
    assert!(!all.contains(&id) && !all.contains(&id2) && !all.contains("Hush"));
    // and a public room deleted afterwards is still announced as removed
    assert_eq!(
        h.rest("frank", post(), &format!("/rooms/{pid}/leave"), None)
            .await
            .0,
        200
    );
    let m = lobby.expect("lobby.room_removed").await;
    assert_eq!(m["payload"]["room_id"], pid);
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn resume_racing_a_kick_never_leaves_the_kicked_socket_attached() {
    let h = Harness::new().await;
    for i in 0..12 {
        let (host, guest): (&str, &str) = (&format!("host{i}"), &format!("guest{i}"));
        let (_, r) = h
            .rest(
                host,
                post(),
                "/rooms",
                Some(json!({"name":"R","max_players":2})),
            )
            .await;
        let id: Uuid = r["room"]["id"].as_str().unwrap().parse().unwrap();
        let code = r["room"]["code"].as_str().unwrap().to_string();
        let (_, j) = h
            .rest(guest, post(), "/rooms/join", Some(json!({"code": code})))
            .await;
        let guest_id = j["room"]["members"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["username"] == guest)
            .unwrap()["user_id"]
            .as_str()
            .unwrap()
            .to_string();
        let mut g = h.ws(guest).await;
        g.send("room.resume", json!({"room_id": id})).await;
        let (k, ()) = tokio::join!(kick(&h, id, host, &guest_id), async {
            let _ = drain_until(&mut g, |m| {
                m["type"] == "error" || m["type"] == "room.kicked"
            })
            .await;
        });
        assert_eq!(k.0, 200);
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert!(
            !h.state
                .hub
                .online_users(id)
                .contains(&guest_id.parse().unwrap()),
            "iteration {i}: kicked user still attached"
        );
    }
}
