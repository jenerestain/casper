//! Single consumer of the event bus: translates domain events into WS messages.

use serde_json::json;
use tokio::sync::broadcast::error::RecvError;

use super::hub::close;
use crate::{app::AppState, events::AppEvent};

pub fn spawn(state: AppState) -> tokio::task::JoinHandle<()> {
    let mut rx = state.bus.subscribe();
    tokio::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(ev) => handle(&state, ev).await,
                Err(RecvError::Lagged(n)) => {
                    // Events were lost: no client can be trusted to hold a complete view.
                    // Closing the sockets makes them reconnect and `room.resume`, which
                    // delivers an authoritative snapshot (game, chat, presence).
                    let closed = state.hub.close_all(close::RESYNC);
                    tracing::warn!(
                        skipped = n,
                        closed,
                        "event dispatcher lagged; closed sockets to force a resync"
                    );
                }
                Err(RecvError::Closed) => break,
            }
        }
    })
}

async fn handle(state: &AppState, ev: AppEvent) {
    let hub = &state.hub;
    match ev {
        AppEvent::RoomChanged { room_id } => match state.rooms.detail(room_id).await {
            Ok(Some(detail)) => {
                hub.broadcast_room(room_id, "room.updated", json!({ "room": detail }));
                // Private rooms never produce any `lobby.*` message (not even a removal).
                if !detail.room.is_private {
                    if detail.room.status == "lobby" {
                        if let Ok(Some(s)) = state.rooms.summary(room_id).await {
                            hub.broadcast_lobby("lobby.room_upsert", json!({ "room": s }));
                        }
                    } else {
                        hub.broadcast_lobby("lobby.room_removed", json!({ "room_id": room_id }));
                    }
                }
            }
            // Deleted meanwhile: `RoomDeleted` (published by the deleter) tells the lobby.
            Ok(None) => hub.drop_room(room_id),
            Err(e) => tracing::warn!(error = %e, "room dispatch failed"),
        },
        AppEvent::ProfileChanged { user_id } => match state.rooms.open_rooms_of(user_id).await {
            // members (name, avatar) are part of RoomDetail: re-send it to everyone at the table
            Ok(ids) => ids
                .into_iter()
                .for_each(|room_id| state.bus.publish(AppEvent::RoomChanged { room_id })),
            Err(e) => tracing::warn!(error = %e, "profile dispatch failed"),
        },
        AppEvent::RoomDeleted {
            room_id,
            was_private,
        } => {
            hub.drop_room(room_id);
            if !was_private {
                hub.broadcast_lobby("lobby.room_removed", json!({ "room_id": room_id }));
            }
        }
        AppEvent::MemberKicked { room_id, user_id } => {
            hub.kick_user(room_id, user_id);
        }
        AppEvent::MemberLeft { room_id, user_id } => hub.evict_user(room_id, user_id),
        AppEvent::GameChanged(u) => {
            arm_turn_timer(state, u.room_id, u.version, &u.status);
            let engine = state.games.engine().clone();
            hub.broadcast_room_with(u.room_id, "game.state", |uid| {
                u.payload_for(engine.as_ref(), uid)
            });
        }
        AppEvent::ChatPosted(m) => {
            hub.broadcast_room(m.room_id, "chat.message", json!({ "message": *m }));
        }
    }
}

/// With `TURN_TIMEOUT_SECS` set: after that long without another move, skip the seat on turn.
pub fn arm_turn_timer(state: &AppState, room_id: uuid::Uuid, version: i32, status: &str) {
    let Some(limit) = state.config.turn_timeout else {
        return;
    };
    if status != "playing" {
        return;
    }
    let games = state.games.clone();
    tokio::spawn(async move {
        tokio::time::sleep(limit).await;
        if let Err(e) = games.skip_if_stale(room_id, version).await {
            tracing::warn!(error = %e, "turn timeout skip failed");
        }
    });
}
