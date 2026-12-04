use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::models::Game;

const COLS: &str = "id, room_id, status, state, version, winners";

pub async fn insert(
    conn: &mut PgConnection,
    room: Uuid,
    engine: &str,
    state: &Value,
) -> sqlx::Result<Game> {
    sqlx::query_as(&format!(
        "INSERT INTO games (room_id, engine, state) VALUES ($1,$2,$3) RETURNING {COLS}"
    ))
    .bind(room)
    .bind(engine)
    .bind(state)
    .fetch_one(conn)
    .await
}

pub async fn find_by_room(conn: &mut PgConnection, room: Uuid) -> sqlx::Result<Option<Game>> {
    sqlx::query_as(&format!("SELECT {COLS} FROM games WHERE room_id=$1"))
        .bind(room)
        .fetch_optional(conn)
        .await
}

pub async fn find_by_room_for_update(
    conn: &mut PgConnection,
    room: Uuid,
) -> sqlx::Result<Option<Game>> {
    sqlx::query_as(&format!(
        "SELECT {COLS} FROM games WHERE room_id=$1 FOR UPDATE"
    ))
    .bind(room)
    .fetch_optional(conn)
    .await
}

/// Returns the version at which `action_id` was applied, if it was.
pub async fn action_version(
    conn: &mut PgConnection,
    game: Uuid,
    action_id: Uuid,
) -> sqlx::Result<Option<i32>> {
    sqlx::query_scalar("SELECT version FROM game_actions WHERE game_id=$1 AND action_id=$2")
        .bind(game)
        .bind(action_id)
        .fetch_optional(conn)
        .await
}

#[allow(clippy::too_many_arguments)]
pub async fn append_action(
    conn: &mut PgConnection,
    game: Uuid,
    version: i32,
    seat: Option<i16>,
    action_id: Uuid,
    action: &Value,
    events: &[Value],
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO game_actions (game_id, version, seat, action_id, action, events) VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(game)
    .bind(version)
    .bind(seat)
    .bind(action_id)
    .bind(action)
    .bind(serde_json::Value::Array(events.to_vec()))
    .execute(conn)
    .await
    .map(|_| ())
}

pub async fn save(
    conn: &mut PgConnection,
    game: Uuid,
    state: &Value,
    version: i32,
    status: &str,
    winners: Option<&Value>,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE games SET state=$2, version=$3, status=$4, winners=$5, updated_at=now() WHERE id=$1")
        .bind(game)
        .bind(state)
        .bind(version)
        .bind(status)
        .bind(winners)
        .execute(conn)
        .await
        .map(|_| ())
}

/// `(room_id, version)` of every game in progress.
pub async fn running(conn: &mut PgConnection) -> sqlx::Result<Vec<(Uuid, i32)>> {
    sqlx::query_as("SELECT room_id, version FROM games WHERE status = 'playing'")
        .fetch_all(conn)
        .await
}
