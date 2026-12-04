//! End-to-end WebSocket flow against a real Postgres (TEST_DATABASE_URL) and a mock
//! Kratos `/sessions/whoami`. Run with `make test` (starts a throwaway Postgres).

use std::{net::SocketAddr, time::Duration};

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
}

async fn mock_kratos() -> SocketAddr {
    use axum::{
        Json, Router,
        http::{HeaderMap, StatusCode},
        routing::get,
    };
    async fn whoami(h: HeaderMap) -> Result<Json<Value>, StatusCode> {
        let cookie = h.get("cookie").and_then(|v| v.to_str().ok()).unwrap_or("");
        let name = cookie
            .split(';')
            .find_map(|c| c.trim().strip_prefix("ory_kratos_session="))
            .ok_or(StatusCode::UNAUTHORIZED)?;
        Ok(Json(json!({
            "active": true,
            "identity": { "id": Uuid::new_v5(&Uuid::NAMESPACE_OID, name.as_bytes()),
                          "traits": { "email": format!("{name}@test.local"), "username": name } }
        })))
    }
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(l, Router::new().route("/sessions/whoami", get(whoami)))
            .await
            .unwrap()
    });
    addr
}

impl Harness {
    /// None when TEST_DATABASE_URL is not set (tests then skip loudly).
    async fn new() -> Option<Self> {
        let admin = std::env::var("TEST_DATABASE_URL").ok().or_else(|| {
            eprintln!("SKIPPED: set TEST_DATABASE_URL (use `make test`)");
            None
        })?;
        let name = format!("casper_test_{}", Uuid::new_v4().simple());
        let admin_pool = sqlx::PgPool::connect(&admin)
            .await
            .expect("connect admin db");
        sqlx::query(&format!("CREATE DATABASE \"{name}\""))
            .execute(&admin_pool)
            .await
            .unwrap();
        let db_url = format!("{}/{name}", admin.rsplit_once('/').unwrap().0);
        let kratos = mock_kratos().await;
        let mut h = Harness {
            addr: "127.0.0.1:0".parse().unwrap(),
            db_url,
            kratos,
            http: reqwest::Client::new(),
            state: unsafe_placeholder(),
        };
        h.boot().await;
        Some(h)
    }

    /// (Re)start the app on the same database: simulates a server restart.
    async fn boot(&mut self) {
        let (k, d) = (format!("http://{}", self.kratos), self.db_url.clone());
        let cfg = Config::from_lookup(|key| match key {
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

    async fn ws(&self, who: &str) -> Client {
        let mut req = format!("ws://{}/api/ws?api_key={KEY}", self.addr)
            .into_client_request()
            .unwrap();
        req.headers_mut().insert(
            "Cookie",
            format!("ory_kratos_session={who}").parse().unwrap(),
        );
        let (s, _) = connect_async(req).await.expect("ws connect");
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
async fn rest_guards_and_validation() {
    let Some(h) = Harness::new().await else {
        return;
    };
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
async fn two_clients_play_disconnect_reconnect_and_resume() {
    let Some(mut h) = Harness::new().await else {
        return;
    };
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
async fn absent_player_is_auto_played_then_forfeits() {
    let Some(h) = Harness::new().await else {
        return;
    };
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
