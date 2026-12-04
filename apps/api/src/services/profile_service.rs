use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    events::{AppEvent, EventBus},
    exceptions::{AppError, AppResult},
    models::Profile,
    repositories::profiles,
    services::auth_service::Identity,
    validators,
};

pub struct ProfileService {
    pool: PgPool,
    bus: EventBus,
}

impl ProfileService {
    pub fn new(pool: PgPool, bus: EventBus) -> Self {
        Self { pool, bus }
    }

    /// Create the app profile on first sight of a Kratos identity; refresh traits otherwise.
    pub async fn ensure(&self, identity: &Identity) -> AppResult<Profile> {
        let mut c = self.pool.acquire().await?;
        let email = identity.email.as_deref();
        // Hot path (every request): nothing to write when the Kratos traits are unchanged.
        let existing = profiles::find_by_kratos(&mut c, identity.id).await?;
        if let Some(p) = existing
            .as_ref()
            .filter(|p| p.username == identity.username && p.email.as_deref() == email)
        {
            return Ok(p.clone());
        }
        let first = profiles::upsert(&mut c, identity.id, &identity.username, email).await;
        let err = match first {
            Ok(p) => return Ok(self.synced(existing.is_some(), p)),
            Err(e) if profiles::is_unique_violation(&e) => e,
            Err(e) => return Err(e.into()),
        };
        // The username is taken by someone else (usernames are unique case-insensitively).
        // Never fail the login for it: an existing profile keeps its current name; a new one
        // gets a suffix derived from the (unique) identity id.
        if let Some(existing) = existing {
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

    /// Kratos traits (username/email) changed for a known profile: tell the rooms it sits in.
    fn synced(&self, changed: bool, p: Profile) -> Profile {
        if changed {
            self.bus.publish(AppEvent::ProfileChanged { user_id: p.id });
        }
        p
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
        let p = profiles::set_display_name(&mut c, id, &name).await?;
        self.bus.publish(AppEvent::ProfileChanged { user_id: id });
        Ok(p)
    }
}
