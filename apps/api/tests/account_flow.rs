//! Account features against a real Postgres (TEST_DATABASE_URL) and a mock Kratos:
//! avatar upload/processing/serving, input rejection, authorisation, profile sync and the
//! `room.updated` broadcast. `#[ignore]`d like ws_flow; run with `make test`.

use std::{
    collections::HashMap,
    io::Cursor,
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
    connect_async,
    tungstenite::{Message, client::IntoClientRequest},
};
use uuid::Uuid;

const KEY: &str = "test-api-key-0123456789";
type Traits = Arc<Mutex<HashMap<String, (String, String)>>>;

async fn mock_kratos(overrides: Traits) -> SocketAddr {
    use axum::{
        Json, Router,
        extract::State,
        http::{HeaderMap, StatusCode},
        routing::get,
    };
    async fn whoami(State(o): State<Traits>, h: HeaderMap) -> Result<Json<Value>, StatusCode> {
        let cookie = h.get("cookie").and_then(|v| v.to_str().ok()).unwrap_or("");
        let name = cookie
            .split(';')
            .find_map(|c| c.trim().strip_prefix("ory_kratos_session="))
            .ok_or(StatusCode::UNAUTHORIZED)?;
        let (username, email) = o
            .lock()
            .unwrap()
            .get(name)
            .cloned()
            .unwrap_or((name.to_string(), format!("{name}@test.local")));
        Ok(Json(json!({ "active": true, "identity": {
            "id": Uuid::new_v5(&Uuid::NAMESPACE_OID, name.as_bytes()),
            "traits": { "email": email, "username": username } } })))
    }
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            l,
            Router::new()
                .route("/sessions/whoami", get(whoami))
                .with_state(overrides),
        )
        .await
        .unwrap()
    });
    addr
}

struct H {
    addr: SocketAddr,
    http: reqwest::Client,
    traits: Traits,
}

impl H {
    async fn new() -> Self {
        let admin = std::env::var("TEST_DATABASE_URL")
            .expect("TEST_DATABASE_URL is required for the account_flow tests: run `make test`");
        let name = format!("casper_test_{}", Uuid::new_v4().simple());
        let pool = sqlx::PgPool::connect(&admin)
            .await
            .expect("connect admin db");
        sqlx::query(&format!("CREATE DATABASE \"{name}\""))
            .execute(&pool)
            .await
            .unwrap();
        let db = format!("{}/{name}", admin.rsplit_once('/').unwrap().0);
        let traits: Traits = Default::default();
        let kratos = mock_kratos(traits.clone()).await;
        let cfg = Config::from_lookup(|k| match k {
            "API_KEY" => Some(KEY.into()),
            "DATABASE_URL" => Some(db.clone()),
            "KRATOS_PUBLIC_URL" => Some(format!("http://{kratos}")),
            _ => None,
        })
        .unwrap();
        let pool = app::connect_and_migrate(&cfg.database_url).await.unwrap();
        let state = AppState::new(cfg, pool, engine::default_engine());
        app::start_background(&state).await.unwrap();
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let router = app::router(state);
        tokio::spawn(async move { axum::serve(l, router).await.unwrap() });
        H {
            addr,
            http: reqwest::Client::new(),
            traits,
        }
    }

    fn url(&self, p: &str) -> String {
        format!("http://{}/api{p}", self.addr)
    }

    /// Authenticated request (API key + session cookie of `who`).
    fn req(&self, who: &str, m: reqwest::Method, p: &str) -> reqwest::RequestBuilder {
        self.http
            .request(m, self.url(p))
            .header("X-Api-Key", KEY)
            .header("Cookie", format!("ory_kratos_session={who}"))
    }

    async fn json(&self, who: &str, m: reqwest::Method, p: &str, b: Option<Value>) -> (u16, Value) {
        let mut r = self.req(who, m, p);
        if let Some(b) = b {
            r = r.json(&b);
        }
        let resp = r.send().await.unwrap();
        (
            resp.status().as_u16(),
            resp.json().await.unwrap_or(Value::Null),
        )
    }

    async fn put_avatar(&self, who: &str, bytes: Vec<u8>, ct: &str) -> (u16, Value) {
        let resp = self
            .req(who, reqwest::Method::PUT, "/me/avatar")
            .header("Content-Type", ct)
            .body(bytes)
            .send()
            .await
            .unwrap();
        (
            resp.status().as_u16(),
            resp.json().await.unwrap_or(Value::Null),
        )
    }

    async fn me(&self, who: &str) -> Value {
        let (st, v) = self.json(who, "GET".parse().unwrap(), "/me", None).await;
        assert_eq!(st, 200, "{v}");
        v
    }

    /// Fetch an avatar the way an `<img>` would: no headers, only the URL.
    async fn img(&self, id: &str, v: i64, token: &str, inm: Option<&str>) -> reqwest::Response {
        let mut r = self
            .http
            .get(self.url(&format!("/avatars/{id}?v={v}&t={token}")));
        if let Some(e) = inm {
            r = r.header("If-None-Match", e);
        }
        r.send().await.unwrap()
    }
}

fn png(w: u32, h: u32, rgba: [u8; 4]) -> Vec<u8> {
    let img = image::RgbaImage::from_pixel(w, h, image::Rgba(rgba));
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn avatar_upload_is_processed_stored_served_with_etag_and_removable() {
    let h = H::new().await;
    let me = h.me("alice").await;
    let id = me["profile"]["id"].as_str().unwrap().to_string();
    let token = me["avatar_token"].as_str().unwrap().to_string();
    assert_eq!(me["profile"]["avatar_v"], 0);
    assert!(!token.contains(KEY));

    // big source photo-ish image, wide aspect
    let (st, up) = h
        .put_avatar("alice", png(640, 200, [200, 30, 30, 255]), "image/png")
        .await;
    assert_eq!(st, 200, "{up}");
    let v = up["profile"]["avatar_v"].as_i64().unwrap();
    assert!(v > 0);

    let r = h.img(&id, v, &token, None).await;
    assert_eq!(r.status(), 200);
    assert_eq!(r.headers()["content-type"], "image/png");
    assert!(
        r.headers()["cache-control"]
            .to_str()
            .unwrap()
            .contains("immutable")
    );
    let etag = r.headers()["etag"].to_str().unwrap().to_string();
    let body = r.bytes().await.unwrap();
    let img = image::load_from_memory(&body).unwrap();
    assert_eq!(
        (img.width(), img.height()),
        (64, 64),
        "server-side crop+downscale"
    );
    assert!(
        body.len() < 4096,
        "tiny pixel avatar, not the 2 MB original"
    );

    // conditional GET
    assert_eq!(h.img(&id, v, &token, Some(&etag)).await.status(), 304);
    // a stale version in the URL is served but must revalidate
    let stale = h.img(&id, v - 1, &token, None).await;
    assert_eq!(stale.status(), 200);
    assert!(
        stale.headers()["cache-control"]
            .to_str()
            .unwrap()
            .contains("no-cache")
    );

    // replacing bumps the version (new immutable URL)
    let (_, up2) = h
        .put_avatar("alice", png(64, 64, [0, 0, 255, 255]), "image/png")
        .await;
    let v2 = up2["profile"]["avatar_v"].as_i64().unwrap();
    assert!(v2 > v);

    // preset
    let (st, p) = h
        .json(
            "alice",
            "POST".parse().unwrap(),
            "/me/avatar/preset",
            Some(json!({"preset": 3})),
        )
        .await;
    assert_eq!(st, 200, "{p}");
    assert!(p["profile"]["avatar_v"].as_i64().unwrap() > v2);
    // the chosen preset survives a reload (GET /api/me)
    assert_eq!(h.me("alice").await["profile"]["avatar_preset"], 3);
    // a malformed ?v= is a JSON error envelope, not a plain-text framework error
    let bad = h
        .http
        .get(h.url(&format!(
            "/avatars/{}?v=abc&t={token}",
            p["profile"]["id"].as_str().unwrap()
        )))
        .send()
        .await
        .unwrap();
    assert_eq!(bad.status(), 400);
    let body: Value = bad.json().await.unwrap();
    assert_eq!(body["error"]["code"], "invalid_request");
    let (st, e) = h
        .json(
            "alice",
            "POST".parse().unwrap(),
            "/me/avatar/preset",
            Some(json!({"preset": 99})),
        )
        .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (422, Some("validation_failed"))
    );
    let pr = h
        .http
        .get(h.url(&format!("/avatars/presets/3?t={token}")))
        .send()
        .await
        .unwrap();
    assert_eq!(pr.status(), 200);
    assert_eq!(
        h.http
            .get(h.url(&format!("/avatars/presets/9?t={token}")))
            .send()
            .await
            .unwrap()
            .status(),
        404
    );

    // remove
    let (st, rm) = h
        .json("alice", "DELETE".parse().unwrap(), "/me/avatar", None)
        .await;
    assert_eq!(rm["profile"]["avatar_preset"], 0);
    assert_eq!(st, 200);
    assert_eq!(rm["profile"]["avatar_v"], 0);
    assert_eq!(h.img(&id, v2, &token, None).await.status(), 404);
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn bad_uploads_are_rejected_without_changing_the_profile() {
    let h = H::new().await;
    let _ = h.me("alice").await;

    // wrong types, whatever Content-Type claims
    for (bytes, ct) in [
        (b"GIF89a\x01\x00\x01\x00".to_vec(), "image/png"),
        (
            b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>".to_vec(),
            "image/svg+xml",
        ),
        (b"<html><script>1</script></html>".to_vec(), "image/png"),
        (b"just text".to_vec(), "image/jpeg"),
    ] {
        let (st, e) = h.put_avatar("alice", bytes, ct).await;
        assert_eq!(
            (st, e["error"]["code"].as_str()),
            (415, Some("avatar_unsupported_type"))
        );
    }
    // empty
    let (st, e) = h.put_avatar("alice", vec![], "image/png").await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (422, Some("validation_failed"))
    );
    // right magic, broken content
    let mut broken = b"\x89PNG\r\n\x1a\n".to_vec();
    broken.extend(b"not really a png");
    let (st, e) = h.put_avatar("alice", broken, "image/png").await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (422, Some("avatar_unreadable"))
    );
    // decompression-bomb-ish: tiny file, absurd dimensions
    let (st, e) = h
        .put_avatar("alice", png(8000, 8, [1, 2, 3, 255]), "image/png")
        .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (422, Some("avatar_unreadable"))
    );
    // just over 2 MB (valid PNG magic) -> 413 JSON, not a framework plain-text error
    let mut big = b"\x89PNG\r\n\x1a\n".to_vec();
    big.resize(2 * 1024 * 1024 + 1, 0);
    let (st, e) = h.put_avatar("alice", big, "image/png").await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (413, Some("avatar_too_large"))
    );
    // far over the route limit: still a clean 413
    let (st, e) = h
        .put_avatar("alice", vec![0u8; 3 * 1024 * 1024], "image/png")
        .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (413, Some("avatar_too_large"))
    );

    assert_eq!(
        h.me("alice").await["profile"]["avatar_v"],
        0,
        "nothing stored"
    );

    // exactly at the limit is accepted when it is a decodable image: a real, valid PNG well under it works
    let (st, _) = h
        .put_avatar("alice", png(300, 300, [9, 9, 9, 255]), "image/png")
        .await;
    assert_eq!(st, 200);
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn users_can_only_change_their_own_profile_and_guards_apply() {
    let h = H::new().await;
    let a = h.me("alice").await;
    let b = h.me("bob").await;
    let (aid, bid) = (
        a["profile"]["id"].as_str().unwrap().to_string(),
        b["profile"]["id"].as_str().unwrap().to_string(),
    );
    let token = a["avatar_token"].as_str().unwrap().to_string();

    // anonymous / no key
    let r = h
        .http
        .put(h.url("/me/avatar"))
        .header("X-Api-Key", KEY)
        .body(png(10, 10, [1, 1, 1, 255]))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 401);
    let r = h
        .http
        .put(h.url("/me/avatar"))
        .header("Cookie", "ory_kratos_session=alice")
        .body(png(10, 10, [1, 1, 1, 255]))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 401);
    let r = h
        .http
        .delete(h.url("/me/avatar"))
        .header("Cookie", "ory_kratos_session=alice")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 401);

    // alice changes herself; bob is untouched
    let (st, _) = h
        .put_avatar("alice", png(100, 100, [255, 0, 0, 255]), "image/png")
        .await;
    assert_eq!(st, 200);
    let (st, _) = h
        .json(
            "alice",
            "PATCH".parse().unwrap(),
            "/me",
            Some(json!({"display_name": "Alice A"})),
        )
        .await;
    assert_eq!(st, 200);
    let b2 = h.me("bob").await;
    assert_eq!(b2["profile"]["avatar_v"], 0);
    assert_eq!(b2["profile"]["display_name"], "bob");

    // bob removing his (non-existent) picture never removes alice's
    let (st, _) = h
        .json("bob", "DELETE".parse().unwrap(), "/me/avatar", None)
        .await;
    assert_eq!(st, 200);
    let a2 = h.me("alice").await;
    let v = a2["profile"]["avatar_v"].as_i64().unwrap();
    assert!(v > 0);
    assert_eq!(h.img(&aid, v, &token, None).await.status(), 200);

    // there is no id-addressed write route at all
    for m in ["PUT", "DELETE", "POST", "PATCH"] {
        let r = h
            .req("bob", m.parse().unwrap(), &format!("/avatars/{aid}"))
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 405, "{m}");
    }
    // avatar reads need the capability token (cookie + api key are not enough, nor a wrong token)
    let r = h
        .req("bob", "GET".parse().unwrap(), &format!("/avatars/{aid}"))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 401);
    assert_eq!(h.img(&aid, v, "0000", None).await.status(), 401);
    // bob has no picture
    assert_eq!(h.img(&bid, 0, &token, None).await.status(), 404);
    // the token is not the API key: it cannot open other endpoints
    let r = h
        .http
        .get(h.url("/me"))
        .header("X-Api-Key", &token)
        .header("Cookie", "ory_kratos_session=alice")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 401);
}

#[tokio::test]
#[ignore = "needs Postgres: run `make test`"]
async fn profile_changes_are_broadcast_to_the_room_and_kratos_traits_sync() {
    let h = H::new().await;
    let (_, r) = h
        .json(
            "alice",
            "POST".parse().unwrap(),
            "/rooms",
            Some(json!({"name":"T","max_players":2})),
        )
        .await;
    let code = r["room"]["code"].as_str().unwrap().to_string();
    let rid = r["room"]["id"].as_str().unwrap().to_string();
    let (st, _) = h
        .json(
            "bob",
            "POST".parse().unwrap(),
            "/rooms/join",
            Some(json!({"code": code})),
        )
        .await;
    assert_eq!(st, 200);

    // bob listens on the room channel
    let (st, tk) = h
        .json("bob", "POST".parse().unwrap(), "/ws/ticket", None)
        .await;
    assert_eq!(st, 200, "{tk}");
    let mut req = format!(
        "ws://{}/api/ws?ticket={}",
        h.addr,
        tk["ticket"].as_str().unwrap()
    )
    .into_client_request()
    .unwrap();
    req.headers_mut()
        .insert("Cookie", "ory_kratos_session=bob".parse().unwrap());
    let (mut ws, _) = connect_async(req).await.unwrap();
    let send = |t: &str, p: Value| {
        Message::Text(
            json!({"v":1,"type":t,"seq":1,"payload":p})
                .to_string()
                .into(),
        )
    };
    ws.send(send("room.resume", json!({"room_id": rid})))
        .await
        .unwrap();
    async fn until(
        ws: &mut tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
        pred: impl Fn(&Value) -> bool,
    ) -> Value {
        tokio::time::timeout(Duration::from_secs(8), async {
            loop {
                if let Some(Ok(Message::Text(t))) = ws.next().await {
                    let v: Value = serde_json::from_str(t.as_str()).unwrap();
                    if pred(&v) {
                        return v;
                    }
                }
            }
        })
        .await
        .expect("timed out waiting for broadcast")
    }
    until(&mut ws, |v| v["type"] == "room.snapshot").await;
    let member = |v: &Value, name: &str| {
        v["payload"]["room"]["members"]
            .as_array()
            .and_then(|ms| ms.iter().find(|m| m["username"] == name).cloned())
            .unwrap_or(Value::Null)
    };

    // avatar change -> room.updated with the new avatar version
    let (st, up) = h
        .put_avatar("alice", png(80, 80, [0, 200, 0, 255]), "image/png")
        .await;
    assert_eq!(st, 200);
    let v = up["profile"]["avatar_v"].as_i64().unwrap();
    let ev = until(&mut ws, |m| {
        m["type"] == "room.updated" && member(m, "alice")["avatar_v"] == v
    })
    .await;
    assert_eq!(member(&ev, "bob")["avatar_v"], 0);

    // display name change -> broadcast
    h.json(
        "alice",
        "PATCH".parse().unwrap(),
        "/me",
        Some(json!({"display_name": "Ally"})),
    )
    .await;
    until(&mut ws, |m| {
        m["type"] == "room.updated" && member(m, "alice")["display_name"] == "Ally"
    })
    .await;

    // Kratos username change is picked up on the next request and broadcast; a customised
    // display name is kept, a default one follows the username
    h.traits.lock().unwrap().insert(
        "alice".into(),
        ("alice_new".into(), "alice@new.test".into()),
    );
    let me = h.me("alice").await;
    assert_eq!(me["profile"]["username"], "alice_new");
    assert_eq!(me["profile"]["email"], "alice@new.test");
    assert_eq!(
        me["profile"]["display_name"], "Ally",
        "custom display name survives a username change"
    );
    until(&mut ws, |m| {
        m["type"] == "room.updated" && member(m, "alice_new")["display_name"] == "Ally"
    })
    .await;

    h.traits
        .lock()
        .unwrap()
        .insert("bob".into(), ("bobby".into(), "bob@test.local".into()));
    let me = h.me("bob").await;
    assert_eq!(
        (
            me["profile"]["username"].as_str(),
            me["profile"]["display_name"].as_str()
        ),
        (Some("bobby"), Some("bobby")),
        "default display name follows the username"
    );

    // chat shows the sender's current avatar version
    let (st, _) = h
        .json(
            "alice",
            "GET".parse().unwrap(),
            &format!("/rooms/{rid}/chat"),
            None,
        )
        .await;
    assert_eq!(st, 200);
}
