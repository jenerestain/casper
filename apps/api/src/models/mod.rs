//! Plain data types mapped from/to the database and serialised to clients.

use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct Profile {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    /// Version of the stored picture; 0 = none (initials). See docs/protocol.md §8.
    pub avatar_v: i64,
    /// 1..=8 when the picture is a preset, else 0 (upload or none).
    pub avatar_preset: i16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(skip)]
    pub kratos_identity_id: Uuid,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct Room {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub host_id: Uuid,
    pub max_players: i16,
    /// Private rooms are not listed; joining needs the room link or code.
    pub is_private: bool,
    /// lobby | playing | finished | closed
    pub status: String,
    pub game_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct Member {
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub avatar_v: i64,
    pub seat: Option<i16>,
    /// present | away | forfeited
    pub presence: String,
    pub joined_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RoomDetail {
    #[serde(flatten)]
    pub room: Room,
    pub members: Vec<Member>,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct RoomSummary {
    pub id: Uuid,
    pub name: String,
    pub host_id: Uuid,
    pub host_name: String,
    pub max_players: i16,
    pub player_count: i64,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct Game {
    pub id: Uuid,
    pub room_id: Uuid,
    pub status: String,
    pub state: serde_json::Value,
    pub version: i32,
    pub winners: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct ChatMessage {
    pub id: i64,
    pub room_id: Uuid,
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub avatar_v: i64,
    pub body: String,
    pub client_msg_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}
