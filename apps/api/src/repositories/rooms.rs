use sqlx::PgConnection;
use uuid::Uuid;

use crate::models::{Member, Room, RoomSummary};

const ROOM: &str =
    "id, code, name, host_id, max_players, is_private, status, game_id, created_at, updated_at";

pub async fn insert(
    conn: &mut PgConnection,
    host: Uuid,
    name: &str,
    max: i16,
    code: &str,
    is_private: bool,
) -> sqlx::Result<Room> {
    sqlx::query_as(&format!(
        "INSERT INTO rooms (host_id, name, max_players, code, is_private) VALUES ($1,$2,$3,$4,$5) RETURNING {ROOM}"
    ))
    .bind(host)
    .bind(name)
    .bind(max)
    .bind(code)
    .bind(is_private)
    .fetch_one(conn)
    .await
}

pub async fn find(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<Room>> {
    sqlx::query_as(&format!("SELECT {ROOM} FROM rooms WHERE id = $1"))
        .bind(id)
        .fetch_optional(conn)
        .await
}

pub async fn find_for_update(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<Room>> {
    sqlx::query_as(&format!(
        "SELECT {ROOM} FROM rooms WHERE id = $1 FOR UPDATE"
    ))
    .bind(id)
    .fetch_optional(conn)
    .await
}

pub async fn find_by_code(conn: &mut PgConnection, code: &str) -> sqlx::Result<Option<Room>> {
    sqlx::query_as(&format!("SELECT {ROOM} FROM rooms WHERE code = $1"))
        .bind(code)
        .fetch_optional(conn)
        .await
}

pub async fn delete(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM rooms WHERE id = $1")
        .bind(id)
        .execute(conn)
        .await
        .map(|_| ())
}

pub async fn set_status(
    conn: &mut PgConnection,
    id: Uuid,
    status: &str,
    game_id: Option<Uuid>,
) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE rooms SET status=$2, game_id=COALESCE($3, game_id), updated_at=now() WHERE id=$1",
    )
    .bind(id)
    .bind(status)
    .bind(game_id)
    .execute(conn)
    .await
    .map(|_| ())
}

pub async fn set_host(conn: &mut PgConnection, id: Uuid, host: Uuid) -> sqlx::Result<()> {
    sqlx::query("UPDATE rooms SET host_id=$2, updated_at=now() WHERE id=$1")
        .bind(id)
        .bind(host)
        .execute(conn)
        .await
        .map(|_| ())
}

pub async fn list(conn: &mut PgConnection, status: &str) -> sqlx::Result<Vec<RoomSummary>> {
    sqlx::query_as(SUMMARY_SQL_LIST)
        .bind(status)
        .fetch_all(conn)
        .await
}

pub async fn summary(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<RoomSummary>> {
    sqlx::query_as(SUMMARY_SQL_ONE)
        .bind(id)
        .fetch_optional(conn)
        .await
}

const SUMMARY_SQL_LIST: &str = "SELECT r.id, r.name, r.host_id, p.username AS host_name, r.max_players,
        (SELECT count(*) FROM room_members m WHERE m.room_id = r.id) AS player_count, r.status, r.created_at
     FROM rooms r JOIN profiles p ON p.id = r.host_id
     WHERE r.status = $1 AND NOT r.is_private ORDER BY r.created_at DESC LIMIT 100";
const SUMMARY_SQL_ONE: &str = "SELECT r.id, r.name, r.host_id, p.username AS host_name, r.max_players,
        (SELECT count(*) FROM room_members m WHERE m.room_id = r.id) AS player_count, r.status, r.created_at
     FROM rooms r JOIN profiles p ON p.id = r.host_id WHERE r.id = $1 AND NOT r.is_private";

pub async fn add_member(conn: &mut PgConnection, room: Uuid, user: Uuid) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO room_members (room_id, user_id) VALUES ($1,$2)")
        .bind(room)
        .bind(user)
        .execute(conn)
        .await
        .map(|_| ())
}

pub async fn remove_member(conn: &mut PgConnection, room: Uuid, user: Uuid) -> sqlx::Result<bool> {
    sqlx::query("DELETE FROM room_members WHERE room_id=$1 AND user_id=$2")
        .bind(room)
        .bind(user)
        .execute(conn)
        .await
        .map(|r| r.rows_affected() > 0)
}

pub async fn members(conn: &mut PgConnection, room: Uuid) -> sqlx::Result<Vec<Member>> {
    sqlx::query_as(
        "SELECT m.user_id, p.username, p.display_name, p.avatar_v, m.seat, m.presence, m.joined_at
         FROM room_members m JOIN profiles p ON p.id = m.user_id
         WHERE m.room_id = $1 ORDER BY COALESCE(m.seat, 99), m.joined_at, m.user_id",
    )
    .bind(room)
    .fetch_all(conn)
    .await
}

pub async fn is_member(conn: &mut PgConnection, room: Uuid, user: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2)")
        .bind(room)
        .bind(user)
        .fetch_one(conn)
        .await
}

pub async fn ban(conn: &mut PgConnection, room: Uuid, user: Uuid, by: Uuid) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO room_bans (room_id, user_id, banned_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
    )
    .bind(room)
    .bind(user)
    .bind(by)
    .execute(conn)
    .await
    .map(|_| ())
}

pub async fn is_banned(conn: &mut PgConnection, room: Uuid, user: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM room_bans WHERE room_id=$1 AND user_id=$2)")
        .bind(room)
        .bind(user)
        .fetch_one(conn)
        .await
}

/// Serialises "one active room per user" checks: concurrent create/join requests of the
/// same user queue up on a transaction-scoped advisory lock (released at commit/rollback).
pub async fn lock_user(conn: &mut PgConnection, user: Uuid) -> sqlx::Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1::text))")
        .bind(user)
        .execute(conn)
        .await
        .map(|_| ())
}

/// The lobby/playing room the user currently occupies (not having forfeited), if any.
pub async fn active_room_of(conn: &mut PgConnection, user: Uuid) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar(
        "SELECT r.id FROM room_members m JOIN rooms r ON r.id = m.room_id
         WHERE m.user_id=$1 AND r.status IN ('lobby','playing') AND m.presence <> 'forfeited' LIMIT 1",
    )
    .bind(user)
    .fetch_optional(conn)
    .await
}

pub async fn set_presence(
    conn: &mut PgConnection,
    room: Uuid,
    user: Uuid,
    presence: &str,
) -> sqlx::Result<bool> {
    sqlx::query("UPDATE room_members SET presence=$3 WHERE room_id=$1 AND user_id=$2 AND presence<>$3 AND presence<>'forfeited'")
        .bind(room)
        .bind(user)
        .bind(presence)
        .execute(conn)
        .await
        .map(|r| r.rows_affected() > 0)
}

pub async fn assign_seats(conn: &mut PgConnection, room: Uuid) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE room_members m SET seat = r.rn - 1, presence = 'present'
         FROM (SELECT user_id, row_number() OVER (ORDER BY joined_at, user_id) AS rn
               FROM room_members WHERE room_id = $1) r
         WHERE m.room_id = $1 AND m.user_id = r.user_id",
    )
    .bind(room)
    .execute(conn)
    .await
    .map(|_| ())
}

pub async fn active_rooms(conn: &mut PgConnection) -> sqlx::Result<Vec<(Uuid, Uuid)>> {
    sqlx::query_as(
        "SELECT m.room_id, m.user_id FROM room_members m JOIN rooms r ON r.id = m.room_id
         WHERE r.status IN ('lobby','playing') AND m.presence <> 'forfeited'",
    )
    .fetch_all(conn)
    .await
}

/// Rooms the user belongs to that can still have viewers (not closed), newest first.
pub async fn open_rooms_of(conn: &mut PgConnection, user: Uuid) -> sqlx::Result<Vec<Uuid>> {
    sqlx::query_scalar(
        "SELECT r.id FROM room_members m JOIN rooms r ON r.id = m.room_id
         WHERE m.user_id=$1 AND r.status IN ('lobby','playing','finished')
         ORDER BY r.updated_at DESC LIMIT 5",
    )
    .bind(user)
    .fetch_all(conn)
    .await
}
