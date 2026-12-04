use sqlx::PgConnection;
use uuid::Uuid;

use crate::models::Profile;

const COLS: &str =
    "id, kratos_identity_id, username, email, display_name, avatar_v, avatar_preset, created_at";

pub async fn upsert(
    conn: &mut PgConnection,
    kratos_id: Uuid,
    username: &str,
    email: Option<&str>,
) -> sqlx::Result<Profile> {
    sqlx::query_as(&format!(
        "INSERT INTO profiles (kratos_identity_id, username, email, display_name)
         VALUES ($1, $2, $3, $2)
         ON CONFLICT (kratos_identity_id) DO UPDATE
           SET username = EXCLUDED.username, email = EXCLUDED.email, updated_at = now(),
               -- a display name that was just the username follows it when the username changes
               display_name = CASE WHEN profiles.display_name = profiles.username
                                   THEN EXCLUDED.username ELSE profiles.display_name END
         RETURNING {COLS}"
    ))
    .bind(kratos_id)
    .bind(username)
    .bind(email)
    .fetch_one(conn)
    .await
}

/// Profile of a Kratos identity, if one exists.
pub async fn find_by_kratos(
    conn: &mut PgConnection,
    kratos_id: Uuid,
) -> sqlx::Result<Option<Profile>> {
    sqlx::query_as(&format!(
        "SELECT {COLS} FROM profiles WHERE kratos_identity_id = $1"
    ))
    .bind(kratos_id)
    .fetch_optional(conn)
    .await
}

/// PostgreSQL unique_violation (e.g. a username that differs only by case).
pub fn is_unique_violation(e: &sqlx::Error) -> bool {
    e.as_database_error()
        .and_then(|d| d.code())
        .is_some_and(|c| c == "23505")
}

pub async fn find(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<Profile>> {
    sqlx::query_as(&format!("SELECT {COLS} FROM profiles WHERE id = $1"))
        .bind(id)
        .fetch_optional(conn)
        .await
}

pub async fn set_display_name(
    conn: &mut PgConnection,
    id: Uuid,
    name: &str,
) -> sqlx::Result<Profile> {
    sqlx::query_as(&format!(
        "UPDATE profiles SET display_name = $2, updated_at = now() WHERE id = $1 RETURNING {COLS}"
    ))
    .bind(id)
    .bind(name)
    .fetch_one(conn)
    .await
}

pub async fn set_avatar_version(
    conn: &mut PgConnection,
    id: Uuid,
    version: i64,
    preset: i16,
) -> sqlx::Result<Profile> {
    sqlx::query_as(&format!(
        "UPDATE profiles SET avatar_v = $2, avatar_preset = $3, updated_at = now() WHERE id = $1 RETURNING {COLS}"
    ))
    .bind(id)
    .bind(version)
    .bind(preset)
    .fetch_one(conn)
    .await
}
