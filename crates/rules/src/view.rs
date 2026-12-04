//! Per-viewer projection of the game state that hides secret information
//! (deck order, other players' face-down reserved cards).

use crate::model::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReservedView {
    pub tier: u8,
    /// `None` when hidden from this viewer.
    pub card: Option<Card>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublicPlayer {
    pub id: PlayerId,
    pub tokens: Tokens,
    pub purchased: Vec<Card>,
    pub reserved: Vec<ReservedView>,
    pub nobles: Vec<Noble>,
    pub prestige: u32,
}

/// The part of [`GameConfig`] clients may see. The shuffle `seed` is secret: it
/// reproduces the deck order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublicConfig {
    pub player_count: u8,
    pub target_score: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublicGameState {
    pub config: PublicConfig,
    pub viewer: Option<PlayerId>,
    pub players: Vec<PublicPlayer>,
    pub bank: Tokens,
    /// Cards left in each deck (order is never revealed).
    pub deck_counts: [usize; 3],
    pub board: [Vec<Card>; 3],
    pub nobles: Vec<Noble>,
    pub current: PlayerId,
    pub phase: Phase,
    pub final_round: bool,
    pub turn_count: u32,
    pub winners: Vec<PlayerId>,
}

/// Build the view `viewer` is allowed to see (`None` = spectator).
pub fn public_view(state: &GameState, viewer: Option<PlayerId>) -> PublicGameState {
    let players = state
        .players
        .iter()
        .map(|p| PublicPlayer {
            id: p.id,
            tokens: p.tokens,
            purchased: p.purchased.clone(),
            reserved: p
                .reserved
                .iter()
                .map(|r| ReservedView {
                    tier: r.card.tier,
                    card: (r.public || viewer == Some(p.id)).then(|| r.card.clone()),
                })
                .collect(),
            nobles: p.nobles.clone(),
            prestige: p.prestige(),
        })
        .collect();
    PublicGameState {
        config: PublicConfig {
            player_count: state.config.player_count,
            target_score: state.config.target_score,
        },
        viewer,
        players,
        bank: state.bank,
        deck_counts: [
            state.decks[0].len(),
            state.decks[1].len(),
            state.decks[2].len(),
        ],
        board: state.board.clone(),
        nobles: state.nobles.clone(),
        current: state.current,
        phase: state.phase.clone(),
        final_round: state.final_round,
        turn_count: state.turn_count,
        winners: state.winners.clone(),
    }
}
