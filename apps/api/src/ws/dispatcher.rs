//! Single consumer of the event bus: translates domain events into WS messages.

use serde_json::json;
use tokio::sync::broadcast::error::RecvError;

use crate::{app::AppState, events::AppEvent};

pub fn spawn(state: AppState) -> tokio::task::JoinHandle<()> {
    let mut rx = state.bus.subscribe();
    tokio::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(ev) => handle(&state, ev).await,
                Err(RecvError::Lagged(n)) => tracing::warn!(
                    skipped = n,
                    "event dispatcher lagged; clients will resync on reconnect"
                ),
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
                if detail.room.status == "lobby" {
                    if let Ok(Some(s)) = state.rooms.summary(room_id).await {
                        hub.broadcast_lobby("lobby.room_upsert", json!({ "room": s }));
                    }
                } else {
                    hub.broadcast_lobby("lobby.room_removed", json!({ "room_id": room_id }));
                }
            }
            Ok(None) => {
                hub.drop_room(room_id);
                hub.broadcast_lobby("lobby.room_removed", json!({ "room_id": room_id }));
            }
            Err(e) => tracing::warn!(error = %e, "room dispatch failed"),
        },
        AppEvent::MemberLeft { room_id, user_id } => hub.evict_user(room_id, user_id),
        AppEvent::GameChanged(u) => {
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
