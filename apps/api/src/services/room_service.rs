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

/// Public tables get a short, typeable code; private ones a 10-character code (50 bits) so
/// that the code cannot be found by guessing. Characters come straight from the OS CSPRNG
/// (`getrandom`); the alphabet has 32 symbols so `byte & 31` is uniform (no modulo bias).
/// The room id is a separate random UUID (v4); a private room is joined with the code only.
pub fn generate_code(private: bool) -> String {
    let mut b = [0u8; 10];
    getrandom::fill(&mut b).expect("OS randomness unavailable");
    debug_assert_eq!(CODE_ALPHABET.len(), 32);
    b.iter()
        .take(if private { 10 } else { 6 })
        .map(|x| CODE_ALPHABET[(x & 31) as usize] as char)
        .collect()
}

fn kicked_error() -> AppError {
    AppError::forbidden("kicked_from_room", "The host removed you from this room")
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
            // A kicked player who was offline never got `room.kicked`: tell them why.
            if rooms::is_banned(&mut c, room, user).await? {
                return Err(kicked_error());
            }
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
            let code = generate_code(input.private);
            if rooms::find_by_code(&mut tx, &code).await?.is_none() {
                room = Some(
                    rooms::insert(
                        &mut tx,
                        host,
                        &input.name,
                        input.max_players,
                        &code,
                        input.private,
                    )
                    .await?,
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
        self.join_inner(user, id, true).await
    }

    /// Join by room id. Private rooms cannot be joined this way (the id is not a secret: it is
    /// visible to members and in URLs); non-members get `room_not_found`, as if it did not exist.
    pub async fn join(&self, user: Uuid, room_id: Uuid) -> AppResult<RoomDetail> {
        self.join_inner(user, room_id, false).await
    }

    async fn join_inner(
        &self,
        user: Uuid,
        room_id: Uuid,
        with_code: bool,
    ) -> AppResult<RoomDetail> {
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
        if room.is_private && !with_code {
            return Err(AppError::not_found("room_not_found", "No such room"));
        }
        if rooms::is_banned(&mut tx, room_id, user).await? {
            return Err(kicked_error());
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
        if deleted {
            self.bus.publish(AppEvent::RoomDeleted {
                room_id,
                was_private: room.is_private,
            });
        } else {
            self.bus.publish(AppEvent::RoomChanged { room_id });
        }
        Ok(())
    }

    /// Host removes a player from the waiting room and bans them from it. Only while the room is
    /// in the lobby: once the game runs, a player leaves through resign/forfeit (see docs/rules.md).
    pub async fn kick(&self, actor: Uuid, room_id: Uuid, target: Uuid) -> AppResult<RoomDetail> {
        validators::kick_target(actor, target)?;
        let mut tx = self.pool.begin().await?;
        let room = rooms::find_for_update(&mut tx, room_id)
            .await?
            .ok_or_else(|| AppError::not_found("room_not_found", "No such room"))?;
        if !rooms::is_member(&mut tx, room_id, actor).await? {
            return Err(AppError::forbidden(
                "not_a_member",
                "You are not in this room",
            ));
        }
        if room.host_id != actor {
            return Err(AppError::forbidden(
                "not_host",
                "Only the host can kick players",
            ));
        }
        if room.status != "lobby" {
            return Err(AppError::conflict(
                "game_in_progress",
                "Players can only be kicked before the game starts",
            ));
        }
        if !rooms::remove_member(&mut tx, room_id, target).await? {
            return Err(AppError::not_found(
                "target_not_member",
                "That player is not in this room",
            ));
        }
        rooms::ban(&mut tx, room_id, target, actor).await?;
        tx.commit().await?;
        self.bus.publish(AppEvent::MemberKicked {
            room_id,
            user_id: target,
        });
        self.bus.publish(AppEvent::RoomChanged { room_id });
        // Built here (the actor is still a member) so a successful kick can never answer 403.
        self.detail(room_id)
            .await?
            .ok_or_else(|| AppError::internal("room vanished"))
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
        let a = generate_code(false);
        let b = generate_code(false);
        assert_eq!(a.len(), 6);
        let p = generate_code(true);
        assert_eq!(p.len(), 10);
        assert!(validators::room_code(&p).is_ok());
        assert!(validators::room_code(&a).is_ok());
        assert_ne!(a, b);
        assert!(p.chars().all(|c| CODE_ALPHABET.contains(&(c as u8))));
        assert!(!a.contains(['0', 'O', '1', 'I']));
    }
}
