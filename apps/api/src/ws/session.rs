//! One task per WebSocket: reader loop + writer task, message handlers.

use std::time::Duration;

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::sync::oneshot;
use uuid::Uuid;

use super::{
    hub::{ConnId, OUTBOX_CAPACITY, Outbox, close},
    presence,
    protocol::{self, PROTOCOL_VERSION, ServerMsg},
    ratelimit::{self, TokenBucket},
};
use crate::{
    app::AppState,
    exceptions::{AppError, AppResult},
    models::Profile,
    services::game_service::AckStatus,
    validators::{self, ActionPayload, ChatSendPayload, ResumePayload},
};

/// Kratos credentials of the upgrade request, kept to re-check the session on `room.resume`.
#[derive(Clone, Default)]
pub struct Credentials {
    pub cookie: Option<String>,
    pub authorization: Option<String>,
}

pub async fn run(state: AppState, socket: WebSocket, profile: Profile, creds: Credentials) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = Outbox::channel(OUTBOX_CAPACITY);
    let conn = state.hub.register(profile.id, tx.clone());
    let heartbeat = state.config.heartbeat_interval;
    let idle = state.config.idle_timeout;

    tx.send(ServerMsg::new(
        "welcome",
        0,
        json!({
            "protocol": PROTOCOL_VERSION,
            "conn_id": conn,
            "user": profile,
            "heartbeat_ms": heartbeat.as_millis() as u64,
            "idle_timeout_ms": idle.as_millis() as u64,
            "reconnect_grace_ms": state.config.reconnect_grace.as_millis() as u64,
            "abandon_after_ms": state.config.abandon_after.as_millis() as u64,
            "server_time": chrono::Utc::now(),
        }),
    ));

    let (close_tx, mut close_rx) = oneshot::channel::<u16>();
    let mut writer = tokio::spawn(async move {
        let mut tick = tokio::time::interval(heartbeat);
        tick.tick().await;
        loop {
            tokio::select! {
                m = rx.recv() => {
                    let Some(m) = m else { break };
                    let Ok(text) = serde_json::to_string(&m) else { continue };
                    if sink.send(Message::Text(text.into())).await.is_err() { break; }
                }
                _ = tick.tick() => {
                    if sink.send(Message::Ping(Vec::new().into())).await.is_err() { break; }
                }
                code = &mut close_rx => {
                    // Flush what is already queued (e.g. the error that explains the close).
                    while let Ok(m) = rx.try_recv() {
                        let Ok(text) = serde_json::to_string(&m) else { continue };
                        if sink.send(Message::Text(text.into())).await.is_err() { break; }
                    }
                    if let Ok(code) = code {
                        let _ = sink
                            .send(Message::Close(Some(CloseFrame { code, reason: "".into() })))
                            .await;
                    }
                    break;
                }
            }
        }
        let _ = sink.close().await;
    });

    let mut all = TokenBucket::new(ratelimit::MSG_BURST, ratelimit::MSG_PER_SEC);
    let mut chat = TokenBucket::new(ratelimit::CHAT_BURST, ratelimit::CHAT_PER_SEC);
    let code = loop {
        let next = tokio::select! {
            code = tx.killed() => break code,
            next = tokio::time::timeout(idle, stream.next()) => next,
        };
        let msg = match next {
            Err(_) => {
                tracing::debug!(conn, "idle timeout");
                break 1000;
            }
            Ok(None) | Ok(Some(Err(_))) => break 1000,
            Ok(Some(Ok(m))) => m,
        };
        match msg {
            Message::Text(t) => {
                if !all.allow() {
                    tracing::debug!(conn, "message rate limit exceeded");
                    break close::POLICY;
                }
                if let Err(code) =
                    handle_text(&state, conn, &profile, &creds, &tx, &mut chat, t.as_str()).await
                {
                    break code;
                }
            }
            Message::Close(_) => break 1000,
            Message::Binary(_) => {
                tx.send(ServerMsg::error(
                    0,
                    &AppError::bad_request("bad_envelope", "binary frames are not supported"),
                ));
            }
            Message::Ping(_) | Message::Pong(_) => {}
        }
    };

    if let Some((room, user)) = state.hub.unregister(conn) {
        presence::on_disconnect(&state, room, user);
    }
    // Let the writer flush queued messages and send the close frame; never wait long.
    // `tx` stays alive until the writer is done so the close frame is not raced by "queue closed".
    let _ = close_tx.send(code);
    if tokio::time::timeout(Duration::from_secs(1), &mut writer)
        .await
        .is_err()
    {
        writer.abort();
    }
}

/// `Err(close_code)` when the connection must be closed.
async fn handle_text(
    state: &AppState,
    conn: ConnId,
    me: &Profile,
    creds: &Credentials,
    tx: &Outbox,
    chat_bucket: &mut TokenBucket,
    text: &str,
) -> Result<(), u16> {
    let env = match protocol::parse_client(text) {
        Ok(e) => e,
        Err(e) => {
            tx.send(ServerMsg::error(0, &e));
            return Ok(());
        }
    };
    if env.kind == "chat.send" && !chat_bucket.allow() {
        tracing::debug!(conn, "chat rate limit exceeded");
        return Err(close::POLICY);
    }
    let reply_to = env.seq;
    match dispatch(state, conn, me, creds, tx, env.kind.as_str(), env.payload).await {
        Ok(Some(ack)) => {
            tx.send(ServerMsg::ack(reply_to, ack));
        }
        Ok(None) => {}
        Err(e) => {
            tx.send(ServerMsg::error(reply_to, &e));
            if matches!(e.code, "session_invalid" | "not_authenticated") {
                return Err(close::POLICY);
            }
        }
    }
    Ok(())
}

fn require_room(state: &AppState, conn: ConnId) -> AppResult<Uuid> {
    state
        .hub
        .conn_room(conn)
        .ok_or_else(|| AppError::conflict("not_in_room", "Send room.resume first"))
}

/// Returns `Some(extra)` for an `ack` reply, `None` when the reply was sent directly.
async fn dispatch(
    state: &AppState,
    conn: ConnId,
    me: &Profile,
    creds: &Credentials,
    tx: &Outbox,
    kind: &str,
    payload: Value,
) -> AppResult<Option<Value>> {
    match kind {
        "ping" => {
            tx.send(ServerMsg::new("pong", 0, json!({ "t": payload.get("t").cloned().unwrap_or(Value::Null), "server_time": chrono::Utc::now() })));
            Ok(None)
        }
        "lobby.subscribe" => {
            state.hub.set_lobby(conn, true);
            let rooms = state.rooms.list("lobby").await?;
            tx.send(ServerMsg::new(
                "lobby.snapshot",
                0,
                json!({ "rooms": rooms }),
            ));
            Ok(None)
        }
        "lobby.unsubscribe" => {
            state.hub.set_lobby(conn, false);
            Ok(Some(json!({ "type": kind })))
        }
        "room.resume" => {
            let p: ResumePayload = validators::payload(payload)?;
            resume(state, conn, me, creds, tx, p).await?;
            Ok(None)
        }
        "game.action" => {
            let room = require_room(state, conn)?;
            let p: ActionPayload = validators::payload(payload)?;
            let ack = state
                .games
                .apply_action(room, me.id, p.action_id, p.action)
                .await?;
            Ok(Some(json!({
                "type": kind,
                "action_id": p.action_id,
                "status": match ack.status { AckStatus::Applied => "applied", AckStatus::Duplicate => "duplicate" },
                "version": ack.version,
            })))
        }
        "game.resign" => {
            let room = require_room(state, conn)?;
            state.games.forfeit(room, me.id).await?;
            Ok(Some(json!({ "type": kind })))
        }
        "chat.send" => {
            let room = require_room(state, conn)?;
            let p: ChatSendPayload = validators::payload(payload)?;
            state
                .chat
                .post(room, me.id, p.client_msg_id, &p.body)
                .await?;
            Ok(Some(
                json!({ "type": kind, "client_msg_id": p.client_msg_id }),
            ))
        }
        other => Err(AppError::bad_request(
            "unknown_type",
            format!("unknown message type '{other}'"),
        )),
    }
}

/// `room.resume`: attach the socket to the room channel and send an authoritative
/// snapshot (room, game view for this player, missed chat, presence).
async fn resume(
    state: &AppState,
    conn: ConnId,
    me: &Profile,
    creds: &Credentials,
    tx: &Outbox,
    p: ResumePayload,
) -> AppResult<()> {
    // The session may have been revoked (logout elsewhere, expiry) since the upgrade.
    let identity = state
        .auth
        .whoami(creds.cookie.as_deref(), creds.authorization.as_deref())
        .await?;
    if identity.id != me.kratos_identity_id {
        return Err(AppError::unauthorized(
            "session_invalid",
            "Session no longer matches this connection",
        ));
    }
    state.rooms.ensure_member(p.room_id, me.id).await?;
    // Attach first so nothing broadcast while we build the snapshot is lost; payloads are idempotent.
    let (prev_offline, newly_online) = state.hub.attach_room(conn, p.room_id);
    if let Some((room, user)) = prev_offline {
        presence::on_disconnect(state, room, user);
    }
    // A kick/leave that committed between `ensure_member` and the attach above has already run
    // its eviction (which could not see this socket). Membership is re-checked now that the
    // socket is attached: either that change is visible here (-> refuse and detach), or its
    // eviction runs after the attach and removes this socket. Any later failure detaches too.
    let attached = async {
        state.rooms.ensure_member(p.room_id, me.id).await?;
        if newly_online {
            presence::on_connect(state, p.room_id, me.id).await;
        }
        build_snapshot(state, me, p).await
    }
    .await;
    let snapshot = match attached {
        Ok(s) => s,
        Err(e) => {
            if let Some((room, user)) = state.hub.detach_conn(conn) {
                presence::on_disconnect(state, room, user);
            }
            return Err(e);
        }
    };
    tx.send(snapshot);
    Ok(())
}

async fn build_snapshot(state: &AppState, me: &Profile, p: ResumePayload) -> AppResult<ServerMsg> {
    let seq = state.hub.seq(p.room_id);
    let detail = state.rooms.detail_for(p.room_id, me.id).await?;
    let game = state
        .games
        .current(p.room_id)
        .await?
        .map(|u| u.payload_for(state.games.engine().as_ref(), me.id));
    let chat = state.chat.catch_up(p.room_id, p.last_chat_id).await?;
    let online = state.hub.online_users(p.room_id);
    let presence_list: Vec<Value> = detail
        .members
        .iter()
        .map(|m| {
            let st = if online.contains(&m.user_id) {
                "connected"
            } else if m.presence == "present" {
                "disconnected"
            } else {
                m.presence.as_str()
            };
            json!({ "user_id": m.user_id, "state": st })
        })
        .collect();
    Ok(ServerMsg::new(
        "room.snapshot",
        seq,
        json!({
            "room": detail,
            "game": game,
            "chat": chat,
            "presence": presence_list,
            "resumed_from_seq": p.last_seq,
            "you": me.id,
        }),
    ))
}
