use sqlx::PgConnection;
use uuid::Uuid;

use crate::models::ChatMessage;

const SELECT: &str = "SELECT c.id, c.room_id, c.user_id, p.username, p.display_name, p.avatar_v, c.body, c.client_msg_id, c.created_at
    FROM chat_messages c JOIN profiles p ON p.id = c.user_id";

/// Inserts a message; `None` means the (room,user,client_msg_id) was already stored.
pub async fn insert(
    conn: &mut PgConnection,
    room: Uuid,
    user: Uuid,
    client_msg_id: Option<Uuid>,
    body: &str,
) -> sqlx::Result<Option<ChatMessage>> {
    let id: Option<i64> = sqlx::query_scalar(
        "INSERT INTO chat_messages (room_id, user_id, client_msg_id, body) VALUES ($1,$2,$3,$4)
         ON CONFLICT DO NOTHING RETURNING id",
    )
    .bind(room)
    .bind(user)
    .bind(client_msg_id)
    .bind(body)
    .fetch_optional(&mut *conn)
    .await?;
    match id {
        None => Ok(None),
        Some(id) => {
            sqlx::query_as(&format!("{SELECT} WHERE c.id = $1"))
                .bind(id)
                .fetch_optional(conn)
                .await
        }
    }
}

/// Messages with id > `after` (oldest first).
pub async fn after(
    conn: &mut PgConnection,
    room: Uuid,
    after: i64,
    limit: i64,
) -> sqlx::Result<Vec<ChatMessage>> {
    sqlx::query_as(&format!(
        "{SELECT} WHERE c.room_id=$1 AND c.id > $2 ORDER BY c.id ASC LIMIT $3"
    ))
    .bind(room)
    .bind(after)
    .bind(limit)
    .fetch_all(conn)
    .await
}

/// Latest messages with id < `before` (returned oldest first).
pub async fn latest(
    conn: &mut PgConnection,
    room: Uuid,
    before: Option<i64>,
    limit: i64,
) -> sqlx::Result<Vec<ChatMessage>> {
    let mut rows: Vec<ChatMessage> = sqlx::query_as(&format!(
        "{SELECT} WHERE c.room_id=$1 AND c.id < $2 ORDER BY c.id DESC LIMIT $3"
    ))
    .bind(room)
    .bind(before.unwrap_or(i64::MAX))
    .bind(limit)
    .fetch_all(conn)
    .await?;
    rows.reverse();
    Ok(rows)
}
