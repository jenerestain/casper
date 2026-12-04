use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    events::{AppEvent, EventBus},
    exceptions::{AppError, AppResult},
    models::ChatMessage,
    repositories::{chat, rooms},
    validators,
};

pub struct ChatService {
    pool: PgPool,
    bus: EventBus,
}

impl ChatService {
    pub fn new(pool: PgPool, bus: EventBus) -> Self {
        Self { pool, bus }
    }

    async fn require_member(&self, room: Uuid, user: Uuid) -> AppResult<()> {
        let mut c = self.pool.acquire().await?;
        if !rooms::is_member(&mut c, room, user).await? {
            return Err(AppError::forbidden(
                "not_a_member",
                "You are not in this room",
            ));
        }
        Ok(())
    }

    /// Persist and broadcast. A retry with the same `client_msg_id` is a no-op.
    pub async fn post(
        &self,
        room: Uuid,
        user: Uuid,
        client_msg_id: Option<Uuid>,
        raw: &str,
    ) -> AppResult<()> {
        let body = validators::chat_body(raw)?;
        self.require_member(room, user).await?;
        let mut c = self.pool.acquire().await?;
        if let Some(msg) = chat::insert(&mut c, room, user, client_msg_id, &body).await? {
            self.bus.publish(AppEvent::ChatPosted(Box::new(msg)));
        }
        Ok(())
    }

    pub async fn history(
        &self,
        room: Uuid,
        user: Uuid,
        before: Option<i64>,
        limit: Option<i64>,
    ) -> AppResult<Vec<ChatMessage>> {
        self.require_member(room, user).await?;
        let mut c = self.pool.acquire().await?;
        Ok(chat::latest(&mut c, room, before, validators::history_limit(limit)).await?)
    }

    /// Messages for a resuming client: everything after `last_chat_id`, else the latest 50.
    pub async fn catch_up(
        &self,
        room: Uuid,
        last_chat_id: Option<i64>,
    ) -> AppResult<Vec<ChatMessage>> {
        let mut c = self.pool.acquire().await?;
        Ok(match last_chat_id {
            Some(id) => chat::after(&mut c, room, id, 200).await?,
            None => chat::latest(&mut c, room, None, 50).await?,
        })
    }
}
