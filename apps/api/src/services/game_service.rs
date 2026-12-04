//! Game lifecycle: start, apply actions (idempotent), auto-play for absent
//! players, forfeit. All state transitions run in one DB transaction holding a
//! row lock on the game, then publish an event *after* commit.
//!
//! Stall policy (see docs/architecture.md): a disconnected seat is first kept
//! (`present`, grace period), then `away` (its turns are *skipped* by the rules,
//! `rules::skip_turn`: no token/card changes, so the table keeps moving) and
//! finally `forfeited` after `ABANDON_AFTER_SECS` (`rules::forfeit`: tokens back
//! to the bank, seat leaves the turn order and the winners). The last player
//! standing wins; if nobody is left the game is `abandoned`. An optional
//! `TURN_TIMEOUT_SECS` applies the same skip to a connected-but-idle player.

use std::sync::Arc;

use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::{
    events::{AppEvent, EventBus, GameUpdate},
    exceptions::{AppError, AppResult},
    models::{Game, Member},
    repositories::{games, rooms},
    services::engine::{Applied, EngineError, GameEngine},
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AckStatus {
    Applied,
    Duplicate,
}

#[derive(Debug, Clone)]
pub struct ActionAck {
    pub status: AckStatus,
    pub version: i32,
}

pub struct GameService {
    pool: PgPool,
    engine: Arc<dyn GameEngine>,
    bus: EventBus,
}

fn illegal(e: EngineError) -> AppError {
    match e {
        EngineError::Illegal(reason) => AppError::new(
            axum::http::StatusCode::UNPROCESSABLE_ENTITY,
            "illegal_action",
            reason.clone(),
        )
        .with_details(json!({ "reason": reason })),
        EngineError::Internal(m) => AppError::internal(m),
    }
}

fn winners_json(w: &Option<Vec<usize>>) -> Option<Value> {
    w.as_ref().map(|w| json!(w))
}

impl GameService {
    pub fn new(pool: PgPool, engine: Arc<dyn GameEngine>, bus: EventBus) -> Self {
        Self { pool, engine, bus }
    }

    pub fn engine(&self) -> &Arc<dyn GameEngine> {
        &self.engine
    }

    fn seats(members: &[Member]) -> Vec<Uuid> {
        let mut m: Vec<&Member> = members.iter().filter(|m| m.seat.is_some()).collect();
        m.sort_by_key(|m| m.seat);
        m.iter().map(|m| m.user_id).collect()
    }

    fn update(
        game: &Game,
        members: &[Member],
        reason: &'static str,
        events: Vec<Value>,
        actor: Option<usize>,
        action_id: Option<Uuid>,
    ) -> GameUpdate {
        GameUpdate {
            room_id: game.room_id,
            game_id: game.id,
            version: game.version,
            status: game.status.clone(),
            reason,
            state: Arc::new(game.state.clone()),
            seats: Self::seats(members),
            events,
            winners: game
                .winners
                .as_ref()
                .and_then(|w| serde_json::from_value(w.clone()).ok()),
            actor_seat: actor,
            action_id,
        }
    }

    // ---- start ---------------------------------------------------------------

    pub async fn start(&self, room_id: Uuid, user: Uuid) -> AppResult<()> {
        let mut tx = self.pool.begin().await?;
        let room = rooms::find_for_update(&mut tx, room_id)
            .await?
            .ok_or_else(|| AppError::not_found("room_not_found", "No such room"))?;
        if room.host_id != user {
            return Err(AppError::forbidden(
                "not_host",
                "Only the host can start the game",
            ));
        }
        if room.status != "lobby" {
            return Err(AppError::conflict(
                "already_started",
                "The game has already started",
            ));
        }
        let n = rooms::members(&mut tx, room_id).await?.len();
        if !(2..=4).contains(&n) {
            return Err(AppError::conflict(
                "not_enough_players",
                "2-4 players are needed to start",
            )
            .with_details(json!({ "players": n })));
        }
        rooms::assign_seats(&mut tx, room_id).await?;
        let seed = u64::from_le_bytes(Uuid::new_v4().as_bytes()[..8].try_into().expect("8 bytes"));
        let state = self.engine.new_game(n, seed).map_err(illegal)?;
        let game = games::insert(&mut tx, room_id, self.engine.name(), &state).await?;
        rooms::set_status(&mut tx, room_id, "playing", Some(game.id)).await?;
        let members = rooms::members(&mut tx, room_id).await?;
        tx.commit().await?;
        self.bus.publish(AppEvent::RoomChanged { room_id });
        self.bus
            .publish(AppEvent::GameChanged(Box::new(Self::update(
                &game,
                &members,
                "started",
                vec![],
                None,
                None,
            ))));
        self.settle(room_id).await
    }

    // ---- actions -------------------------------------------------------------

    pub async fn apply_action(
        &self,
        room_id: Uuid,
        user: Uuid,
        action_id: Uuid,
        action: Value,
    ) -> AppResult<ActionAck> {
        let mut tx = self.pool.begin().await?;
        let (game, members) = self.lock(&mut tx, room_id).await?;
        // Membership first, so a non-member cannot probe action ids of other rooms' games.
        let me = members
            .iter()
            .find(|m| m.user_id == user)
            .ok_or_else(|| AppError::forbidden("not_a_member", "You are not in this room"))?;
        // Idempotency: a retried action id is acknowledged, never re-applied.
        if let Some(v) = games::action_version(&mut tx, game.id, action_id).await? {
            return Ok(ActionAck {
                status: AckStatus::Duplicate,
                version: v,
            });
        }
        if me.presence == "forfeited" {
            return Err(AppError::forbidden("forfeited", "You have left this game"));
        }
        if game.status != "playing" {
            return Err(AppError::conflict("game_over", "The game is over"));
        }
        let seat = me
            .seat
            .ok_or_else(|| AppError::conflict("not_seated", "No seat assigned"))?
            as usize;
        if self.engine.turn(&game.state) != Some(seat) {
            return Err(AppError::conflict("not_your_turn", "It is not your turn"));
        }
        let applied = self
            .engine
            .apply(&game.state, seat, &action)
            .map_err(illegal)?;
        let upd = self
            .commit(
                &mut tx,
                game,
                &members,
                Some(seat),
                action_id,
                &action,
                applied,
                "action",
            )
            .await?;
        let version = upd.version;
        tx.commit().await?;
        self.publish_game(upd);
        self.settle(room_id).await?;
        Ok(ActionAck {
            status: AckStatus::Applied,
            version,
        })
    }

    /// Persist a transition (state, log entry, finish bookkeeping) and build the event.
    #[allow(clippy::too_many_arguments)]
    async fn commit(
        &self,
        tx: &mut PgConnection,
        mut game: Game,
        members: &[Member],
        seat: Option<usize>,
        action_id: Uuid,
        action: &Value,
        applied: Applied,
        reason: &'static str,
    ) -> AppResult<GameUpdate> {
        game.version += 1;
        game.state = applied.state;
        let winners = self.engine.winners(&game.state);
        if winners.is_some() {
            game.status = "finished".into();
            game.winners = winners_json(&winners);
        }
        games::append_action(
            tx,
            game.id,
            game.version,
            seat.map(|s| s as i16),
            action_id,
            action,
            &applied.events,
        )
        .await?;
        games::save(
            tx,
            game.id,
            &game.state,
            game.version,
            &game.status,
            game.winners.as_ref(),
        )
        .await?;
        if game.status == "finished" {
            rooms::set_status(tx, game.room_id, "finished", None).await?;
        }
        Ok(Self::update(
            &game,
            members,
            reason,
            applied.events,
            seat,
            Some(action_id),
        ))
    }

    fn publish_game(&self, upd: GameUpdate) {
        if upd.status != "playing" {
            self.bus.publish(AppEvent::RoomChanged {
                room_id: upd.room_id,
            });
        }
        self.bus.publish(AppEvent::GameChanged(Box::new(upd)));
    }

    async fn lock(&self, tx: &mut PgConnection, room_id: Uuid) -> AppResult<(Game, Vec<Member>)> {
        let game = games::find_by_room_for_update(tx, room_id)
            .await?
            .ok_or_else(|| AppError::not_found("game_not_found", "No game in this room"))?;
        let members = rooms::members(tx, room_id).await?;
        Ok((game, members))
    }

    // ---- absent players -------------------------------------------------------

    /// While the seat to move is not `present` and somebody else still is, skip it.
    pub async fn settle(&self, room_id: Uuid) -> AppResult<()> {
        for _ in 0..16 {
            let mut tx = self.pool.begin().await?;
            let Some(game) = games::find_by_room_for_update(&mut tx, room_id).await? else {
                return Ok(());
            };
            if game.status != "playing" {
                return Ok(());
            }
            let members = rooms::members(&mut tx, room_id).await?;
            let Some(turn) = self.engine.turn(&game.state) else {
                return Ok(());
            };
            let on_turn = members.iter().find(|m| m.seat == Some(turn as i16));
            let anyone_present = members.iter().any(|m| m.presence == "present");
            match on_turn {
                Some(m) if m.presence != "present" && anyone_present => {}
                _ => return Ok(()),
            }
            let upd = self
                .skip_in_tx(&mut tx, game, &members, turn, "auto_skip")
                .await?;
            tx.commit().await?;
            self.publish_game(upd);
        }
        Ok(())
    }

    async fn skip_in_tx(
        &self,
        tx: &mut PgConnection,
        game: Game,
        members: &[Member],
        seat: usize,
        reason: &'static str,
    ) -> AppResult<GameUpdate> {
        let applied = self.engine.skip_turn(&game.state, seat).map_err(illegal)?;
        self.commit(
            tx,
            game,
            members,
            Some(seat),
            Uuid::new_v4(),
            &json!({"type": "skip_turn", "reason": reason}),
            applied,
            reason,
        )
        .await
    }

    /// Per-turn timeout: if the game is still at `version` (nobody moved), skip the seat on turn.
    pub async fn skip_if_stale(&self, room_id: Uuid, version: i32) -> AppResult<()> {
        let mut tx = self.pool.begin().await?;
        let Some(game) = games::find_by_room_for_update(&mut tx, room_id).await? else {
            return Ok(());
        };
        if game.status != "playing" || game.version != version {
            return Ok(());
        }
        let Some(turn) = self.engine.turn(&game.state) else {
            return Ok(());
        };
        let members = rooms::members(&mut tx, room_id).await?;
        let upd = self
            .skip_in_tx(&mut tx, game, &members, turn, "timeout_skip")
            .await?;
        tx.commit().await?;
        self.publish_game(upd);
        self.settle(room_id).await
    }

    /// `(room, version)` of every running game (to re-arm turn timers after a restart).
    pub async fn running(&self) -> AppResult<Vec<(Uuid, i32)>> {
        let mut c = self.pool.acquire().await?;
        Ok(games::running(&mut c).await?)
    }

    /// Resign / abandon-timeout. Idempotent. The seat's tokens return to the bank and its
    /// reserved cards leave the game (`rules::forfeit`); the last player standing wins.
    pub async fn forfeit(&self, room_id: Uuid, user: Uuid) -> AppResult<()> {
        let mut tx = self.pool.begin().await?;
        let (mut game, _) = self.lock(&mut tx, room_id).await?;
        if game.status != "playing" {
            return Ok(());
        }
        if !rooms::set_presence(&mut tx, room_id, user, "forfeited").await? {
            return Ok(());
        }
        let members = rooms::members(&mut tx, room_id).await?;
        let seat = members
            .iter()
            .find(|m| m.user_id == user)
            .and_then(|m| m.seat)
            .map(|s| s as usize);
        let mut events = vec![];
        if let Some(seat) = seat {
            match self.engine.forfeit(&game.state, seat) {
                Ok(applied) => {
                    game.state = applied.state;
                    events = applied.events;
                }
                // Seat already out of the game state: only the membership changes.
                Err(EngineError::Illegal(_)) => {}
                Err(e) => return Err(illegal(e)),
            }
        }
        let any_active = members.iter().any(|m| m.presence != "forfeited");
        if !any_active {
            game.status = "abandoned".into();
            game.winners = None;
        } else if let Some(w) = self.engine.winners(&game.state) {
            game.status = "finished".into();
            game.winners = winners_json(&Some(w));
        }
        game.version += 1;
        let aid = Uuid::new_v4();
        games::append_action(
            &mut tx,
            game.id,
            game.version,
            seat.map(|s| s as i16),
            aid,
            &json!({"type": "forfeit"}),
            &events,
        )
        .await?;
        games::save(
            &mut tx,
            game.id,
            &game.state,
            game.version,
            &game.status,
            game.winners.as_ref(),
        )
        .await?;
        if game.status != "playing" {
            let room_status = if game.status == "abandoned" {
                "closed"
            } else {
                "finished"
            };
            rooms::set_status(&mut tx, room_id, room_status, None).await?;
        }
        let upd = Self::update(&game, &members, "forfeit", events, seat, Some(aid));
        tx.commit().await?;
        self.bus.publish(AppEvent::RoomChanged { room_id });
        self.bus.publish(AppEvent::GameChanged(Box::new(upd)));
        self.settle(room_id).await
    }

    // ---- reads -----------------------------------------------------------------

    /// Current game as an update (for snapshots); `None` if the room has no game yet.
    pub async fn current(&self, room_id: Uuid) -> AppResult<Option<GameUpdate>> {
        let mut c = self.pool.acquire().await?;
        let Some(game) = games::find_by_room(&mut c, room_id).await? else {
            return Ok(None);
        };
        let members = rooms::members(&mut c, room_id).await?;
        Ok(Some(Self::update(
            &game,
            &members,
            "snapshot",
            vec![],
            None,
            None,
        )))
    }
}

impl GameUpdate {
    /// Per-recipient payload of a `game.state` message.
    pub fn payload_for(&self, engine: &dyn GameEngine, user: Uuid) -> Value {
        // `None` = spectator (not seated): sees no private information at all.
        let seat = self.seats.iter().position(|u| *u == user);
        json!({
            "game_id": self.game_id,
            "version": self.version,
            "status": self.status,
            "reason": self.reason,
            "you_seat": seat,
            "turn_seat": engine.turn(&self.state),
            "seats": self.seats,
            "view": engine.public_view(&self.state, seat),
            "events": engine.redact_events(&self.events, seat),
            "actor_seat": self.actor_seat,
            "action_id": self.action_id,
            "winners": self.winners.as_ref().map(|w| w.iter().filter_map(|i| self.seats.get(*i)).collect::<Vec<_>>()),
        })
    }
}
