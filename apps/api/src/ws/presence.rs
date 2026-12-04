//! Connect/disconnect handling and the reconnect grace policy.
//!
//! Disconnect → broadcast `disconnected` → after `RECONNECT_GRACE_SECS`:
//!   lobby: the member is removed; playing: the seat becomes `away` (turns are auto-played).
//! After `ABANDON_AFTER_SECS` total: the seat is `forfeited`.
//! Any reconnect before then bumps a generation counter that cancels the timers.

use serde_json::json;
use uuid::Uuid;

use crate::app::AppState;

pub async fn on_connect(state: &AppState, room: Uuid, user: Uuid) {
    state.hub.bump_gen(room, user);
    // away -> present (forfeited stays forfeited)
    if let Err(e) = state.rooms.set_presence(room, user, "present").await {
        tracing::warn!(error = %e, "set_presence failed");
    }
    state.hub.broadcast_room(
        room,
        "presence",
        json!({ "user_id": user, "state": "connected" }),
    );
}

pub fn on_disconnect_if_offline(state: &AppState, room: Uuid, user: Uuid) {
    if !state.hub.user_online(room, user) {
        on_disconnect(state, room, user);
    }
}

pub fn on_disconnect(state: &AppState, room: Uuid, user: Uuid) {
    let generation = state.hub.bump_gen(room, user);
    let grace = state.config.reconnect_grace;
    state.hub.broadcast_room(
        room,
        "presence",
        json!({ "user_id": user, "state": "disconnected", "grace_ms": grace.as_millis() as u64 }),
    );
    let state = state.clone();
    tokio::spawn(async move {
        if !still_gone(&state, room, user, generation, grace).await {
            return;
        }
        let Ok(Some(detail)) = state.rooms.detail(room).await else {
            return;
        };
        if !detail.members.iter().any(|m| m.user_id == user) {
            return;
        }
        match detail.room.status.as_str() {
            "lobby" => {
                let _ = state.rooms.leave(user, room).await;
                return;
            }
            "playing" => {
                if state
                    .rooms
                    .set_presence(room, user, "away")
                    .await
                    .unwrap_or(false)
                {
                    state.hub.broadcast_room(
                        room,
                        "presence",
                        json!({ "user_id": user, "state": "away" }),
                    );
                }
                if let Err(e) = state.games.settle(room).await {
                    tracing::warn!(error = %e, "settle failed");
                }
            }
            _ => return,
        }
        let remaining = state.config.abandon_after.saturating_sub(grace);
        if !still_gone(&state, room, user, generation, remaining).await {
            return;
        }
        state.hub.broadcast_room(
            room,
            "presence",
            json!({ "user_id": user, "state": "forfeited" }),
        );
        if let Err(e) = state.games.forfeit(room, user).await {
            tracing::warn!(error = %e, "forfeit failed");
        }
    });
}

async fn still_gone(
    state: &AppState,
    room: Uuid,
    user: Uuid,
    generation: u64,
    wait: std::time::Duration,
) -> bool {
    tokio::time::sleep(wait).await;
    state.hub.gen_matches(room, user, generation) && !state.hub.user_online(room, user)
}
