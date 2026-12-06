//! In-process event bus. Services publish domain events after committing to the
//! database; the WebSocket dispatcher (`ws::dispatcher`) is the single consumer
//! and turns them into per-connection messages.
//!
//! Ordering: events are published *after* the transaction commits, from the task that
//! ran it, so two concurrent transactions can publish in either order; the bus
//! itself only guarantees FIFO per publisher. Game payloads therefore carry the game
//! `version` (clients drop anything older than what they hold) and `room.resume`
//! always sends an authoritative snapshot. The bus is bounded: a slow consumer
//! that lags is handled by the dispatcher with a forced resync (see `ws::dispatcher`).

use std::sync::Arc;

use serde_json::Value;
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::models::ChatMessage;

#[derive(Debug, Clone)]
pub struct GameUpdate {
    pub room_id: Uuid,
    pub game_id: Uuid,
    pub version: i32,
    pub status: String,
    /// `started` | `action` | `auto_skip` | `timeout_skip` | `forfeit` | `snapshot`
    pub reason: &'static str,
    pub state: Arc<Value>,
    /// user ids indexed by seat
    pub seats: Vec<Uuid>,
    pub events: Vec<Value>,
    pub winners: Option<Vec<usize>>,
    pub actor_seat: Option<usize>,
    pub action_id: Option<Uuid>,
}

#[derive(Debug, Clone)]
pub enum AppEvent {
    /// Room membership/status changed (room may also have been deleted).
    RoomChanged {
        room_id: Uuid,
    },
    /// The room row is gone (last member left). `was_private` decides whether the lobby is told:
    /// nothing about a private room may ever reach a `lobby.*` message.
    RoomDeleted {
        room_id: Uuid,
        was_private: bool,
    },
    /// A user is no longer a member of the room.
    MemberLeft {
        room_id: Uuid,
        user_id: Uuid,
    },
    /// The host removed a user from a waiting room (they are also banned from it).
    MemberKicked {
        room_id: Uuid,
        user_id: Uuid,
    },
    /// A profile changed (display name, username, email, avatar): rooms the user sits in are refreshed.
    ProfileChanged {
        user_id: Uuid,
    },
    GameChanged(Box<GameUpdate>),
    ChatPosted(Box<ChatMessage>),
}

#[derive(Clone)]
pub struct EventBus {
    tx: broadcast::Sender<AppEvent>,
}

impl Default for EventBus {
    fn default() -> Self {
        Self::new()
    }
}

impl EventBus {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(4096);
        Self { tx }
    }
    pub fn publish(&self, event: AppEvent) {
        // No subscribers is fine (e.g. unit tests).
        let _ = self.tx.send(event);
    }
    pub fn subscribe(&self) -> broadcast::Receiver<AppEvent> {
        self.tx.subscribe()
    }
}
