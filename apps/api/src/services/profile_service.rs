use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    exceptions::{AppError, AppResult},
    models::Profile,
    repositories::profiles,
    services::auth_service::Identity,
    validators,
};

pub struct ProfileService {
    pool: PgPool,
}

impl ProfileService {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }

    /// Create the app profile on first sight of a Kratos identity; refresh traits otherwise.
    pub async fn ensure(&self, identity: &Identity) -> AppResult<Profile> {
        let mut c = self.pool.acquire().await?;
        let email = identity.email.as_deref();
        let first = profiles::upsert(&mut c, identity.id, &identity.username, email).await;
        let err = match first {
            Ok(p) => return Ok(p),
            Err(e) if profiles::is_unique_violation(&e) => e,
            Err(e) => return Err(e.into()),
        };
        // The username is taken by someone else (usernames are unique case-insensitively).
        // Never fail the login for it: an existing profile keeps its current name; a new one
        // gets a suffix derived from the (unique) identity id.
        if let Some(existing) = profiles::find_by_kratos(&mut c, identity.id).await? {
            return Ok(existing);
        }
        let short = identity.id.simple().to_string();
        for candidate in [
            format!("{}-{}", identity.username, &short[..6]),
            format!("player-{}", &short[..12]),
        ] {
            match profiles::upsert(&mut c, identity.id, &candidate, email).await {
                Ok(p) => return Ok(p),
                Err(e) if profiles::is_unique_violation(&e) => continue,
                Err(e) => return Err(e.into()),
            }
        }
        Err(err.into())
    }

    pub async fn get(&self, id: Uuid) -> AppResult<Profile> {
        let mut c = self.pool.acquire().await?;
        profiles::find(&mut c, id)
            .await?
            .ok_or_else(|| AppError::not_found("profile_not_found", "No such profile"))
    }

    pub async fn update_display_name(&self, id: Uuid, raw: &str) -> AppResult<Profile> {
        let name = validators::display_name(raw)?;
        let mut c = self.pool.acquire().await?;
        Ok(profiles::set_display_name(&mut c, id, &name).await?)
    }
}
