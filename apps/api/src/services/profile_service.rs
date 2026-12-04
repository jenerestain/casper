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
        Ok(profiles::upsert(
            &mut c,
            identity.id,
            &identity.username,
            identity.email.as_deref(),
        )
        .await?)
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
