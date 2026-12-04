use sqlx::PgConnection;
use uuid::Uuid;

use crate::{models::Profile, repositories::profiles, services::avatar_service::StoredAvatar};

/// Store (replace) the avatar of `profile` and point the profile at the new version.
pub async fn set(
    conn: &mut PgConnection,
    profile: Uuid,
    png: &[u8],
    etag: &str,
    kind: &str,
    preset: i16,
) -> sqlx::Result<Profile> {
    let version: i64 = sqlx::query_scalar("SELECT nextval('avatar_version_seq')")
        .fetch_one(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO avatars (profile_id, png, etag, version, kind) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (profile_id) DO UPDATE
           SET png = EXCLUDED.png, etag = EXCLUDED.etag, version = EXCLUDED.version,
               kind = EXCLUDED.kind, updated_at = now()",
    )
    .bind(profile)
    .bind(png)
    .bind(etag)
    .bind(version)
    .bind(kind)
    .execute(&mut *conn)
    .await?;
    profiles::set_avatar_version(conn, profile, version, preset).await
}

pub async fn clear(conn: &mut PgConnection, profile: Uuid) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM avatars WHERE profile_id = $1")
        .bind(profile)
        .execute(&mut *conn)
        .await?;
    profiles::set_avatar_version(conn, profile, 0, 0)
        .await
        .map(|_| ())
}

pub async fn get(conn: &mut PgConnection, profile: Uuid) -> sqlx::Result<Option<StoredAvatar>> {
    let row: Option<(Vec<u8>, String, i64)> =
        sqlx::query_as("SELECT png, etag, version FROM avatars WHERE profile_id = $1")
            .bind(profile)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(png, etag, version)| StoredAvatar { png, etag, version }))
}
