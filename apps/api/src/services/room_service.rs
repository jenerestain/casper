use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    events::{AppEvent, EventBus},
    exceptions::{AppError, AppResult},
    models::{Room, RoomDetail, RoomSummary},
    repositories::rooms,
    validators::{self, CreateRoom},
};

const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub fn generate_code() -> String {
    let b = *Uuid::new_v4().as_bytes();
    (0..6)
        .map(|i| CODE_ALPHABET[b[i] as usize % CODE_ALPHABET.len()] as char)
        .collect()
}

pub struct RoomService {
    pool: PgPool,
    bus: EventBus,
}

impl RoomService {
    pub fn new(pool: PgPool, bus: EventBus) -> Self {
        Self { pool, bus }
    }

    pub async fn list(&self, status: &str) -> AppResult<Vec<RoomSummary>> {
        if !matches!(status, "lobby" | "playing" | "finished") {
            return Err(AppError::bad_request(
                "bad_status",
                "status must be lobby, playing or finished",
            ));
        }
        let mut c = self.pool.acquire().await?;
        Ok(rooms::list(&mut c, status).await?)
    }

    pub async fn summary(&self, id: Uuid) -> AppResult<Option<RoomSummary>> {
        let mut c = self.pool.acquire().await?;
        Ok(rooms::summary(&mut c, id).await?)
    }

    pub async fn detail(&self, id: Uuid) -> AppResult<Option<RoomDetail>> {
        let mut c = self.pool.acquire().await?;
        let Some(room) = rooms::find(&mut c, id).await? else {
            return Ok(None);
        };
        let members = rooms::members(&mut c, id).await?;
        Ok(Some(RoomDetail { room, members }))
    }

    /// Detail visible only to members.
    pub async fn detail_for(&self, id: Uuid, user: Uuid) -> AppResult<RoomDetail> {
        let d = self
            .detail(id)
            .await?
            .ok_or_else(|| AppError::not_found("room_not_found", "No such room"))?;
        if !d.members.iter().any(|m| m.user_id == user) {
            return Err(AppError::forbidden(
                "not_a_member",
                "You are not in this room",
            ));
        }
        Ok(d)
    }

    pub async fn ensure_member(&self, room: Uuid, user: Uuid) -> AppResult<()> {
        let mut c = self.pool.acquire().await?;
        if rooms::find(&mut c, room).await?.is_none() {
            return Err(AppError::not_found("room_not_found", "No such room"));
        }
        if !rooms::is_member(&mut c, room, user).await? {
            return Err(AppError::forbidden(
                "not_a_member",
                "You are not in this room",
            ));
        }
        Ok(())
    }

    pub async fn create(&self, host: Uuid, input: CreateRoom) -> AppResult<RoomDetail> {
        let mut tx = self.pool.begin().await?;
        rooms::lock_user(&mut tx, host).await?;
        if let Some(room_id) = rooms::active_room_of(&mut tx, host).await? {
            return Err(
                AppError::conflict("already_in_room", "Leave your current room first")
                    .with_details(serde_json::json!({ "room_id": room_id })),
            );
        }
        let mut room: Option<Room> = None;
        for _ in 0..5 {
            let code = generate_code();
            if rooms::find_by_code(&mut tx, &code).await?.is_none() {
                room = Some(
                    rooms::insert(&mut tx, host, &input.name, input.max_players, &code).await?,
                );
                break;
            }
        }
        let room = room.ok_or_else(|| AppError::internal("could not allocate room code"))?;
        rooms::add_member(&mut tx, room.id, host).await?;
        tx.commit().await?;
        self.bus.publish(AppEvent::RoomChanged { room_id: room.id });
        self.detail(room.id)
            .await?
            .ok_or_else(|| AppError::internal("room vanished"))
    }

    pub async fn join_by_code(&self, user: Uuid, raw_code: &str) -> AppResult<RoomDetail> {
        let code = validators::room_code(raw_code)?;
        let id = {
            let mut c = self.pool.acquire().await?;
            rooms::find_by_code(&mut c, &code).await?
        }
        .ok_or_else(|| AppError::not_found("room_not_found", "No room with that code"))?
        .id;
        self.join(user, id).await
    }

    pub async fn join(&self, user: Uuid, room_id: Uuid) -> AppResult<RoomDetail> {
        let mut tx = self.pool.begin().await?;
        let room = rooms::find_for_update(&mut tx, room_id)
            .await?
            .ok_or_else(|| AppError::not_found("room_not_found", "No such room"))?;
        if rooms::is_member(&mut tx, room_id, user).await? {
            // Idempotent: already in this room.
            tx.rollback().await?;
            return self
                .detail(room_id)
                .await?
                .ok_or_else(|| AppError::internal("room vanished"));
        }
        if room.status != "lobby" {
            return Err(AppError::conflict(
                "room_not_joinable",
                "The game has already started",
            ));
        }
        rooms::lock_user(&mut tx, user).await?;
        if let Some(other) = rooms::active_room_of(&mut tx, user).await? {
            return Err(
                AppError::conflict("already_in_room", "Leave your current room first")
                    .with_details(serde_json::json!({ "room_id": other })),
            );
        }
        let count = rooms::members(&mut tx, room_id).await?.len();
        if count >= room.max_players as usize {
            return Err(AppError::conflict("room_full", "The room is full"));
        }
        rooms::add_member(&mut tx, room_id, user).await?;
        tx.commit().await?;
        self.bus.publish(AppEvent::RoomChanged { room_id });
        self.detail(room_id)
            .await?
            .ok_or_else(|| AppError::internal("room vanished"))
    }

    /// Leave a lobby. During a game use resign (`GameService::forfeit`).
    pub async fn leave(&self, user: Uuid, room_id: Uuid) -> AppResult<()> {
        let mut tx = self.pool.begin().await?;
        let room = rooms::find_for_update(&mut tx, room_id)
            .await?
            .ok_or_else(|| AppError::not_found("room_not_found", "No such room"))?;
        if !rooms::is_member(&mut tx, room_id, user).await? {
            return Err(AppError::forbidden(
                "not_a_member",
                "You are not in this room",
            ));
        }
        match room.status.as_str() {
            "playing" => {
                return Err(AppError::conflict(
                    "game_in_progress",
                    "Resign the game instead of leaving",
                ));
            }
            "lobby" => {}
            _ => return Ok(()), // finished/closed rooms keep their roster
        }
        rooms::remove_member(&mut tx, room_id, user).await?;
        let rest = rooms::members(&mut tx, room_id).await?;
        let deleted = rest.is_empty();
        if deleted {
            rooms::delete(&mut tx, room_id).await?;
        } else if room.host_id == user {
            rooms::set_host(&mut tx, room_id, rest[0].user_id).await?;
        }
        tx.commit().await?;
        self.bus.publish(AppEvent::MemberLeft {
            room_id,
            user_id: user,
        });
        self.bus.publish(AppEvent::RoomChanged { room_id });
        Ok(())
    }

    pub async fn set_presence(&self, room: Uuid, user: Uuid, presence: &str) -> AppResult<bool> {
        let mut c = self.pool.acquire().await?;
        Ok(rooms::set_presence(&mut c, room, user, presence).await?)
    }

    pub async fn presence_of(&self, room: Uuid, user: Uuid) -> AppResult<Option<String>> {
        let d = self.detail(room).await?;
        Ok(d.and_then(|d| {
            d.members
                .into_iter()
                .find(|m| m.user_id == user)
                .map(|m| m.presence)
        }))
    }

    /// Rooms whose members should hear about a profile change of `user`.
    pub async fn open_rooms_of(&self, user: Uuid) -> AppResult<Vec<Uuid>> {
        let mut c = self.pool.acquire().await?;
        Ok(rooms::open_rooms_of(&mut c, user).await?)
    }

    pub async fn all_active_memberships(&self) -> AppResult<Vec<(Uuid, Uuid)>> {
        let mut c = self.pool.acquire().await?;
        Ok(rooms::active_rooms(&mut c).await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_valid_and_varied() {
        let a = generate_code();
        let b = generate_code();
        assert_eq!(a.len(), 6);
        assert!(validators::room_code(&a).is_ok());
        assert_ne!(a, b);
        assert!(!a.contains(['0', 'O', '1', 'I']));
    }
}
