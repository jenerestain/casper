//! Game setup and rule enforcement.

use crate::data::{all_cards, all_nobles};
use crate::model::*;
use rand::seq::SliceRandom;
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;

pub const TARGET_SCORE: u8 = 15;
pub const HAND_LIMIT: u8 = 10;
pub const RESERVE_LIMIT: usize = 3;

/// Create a fresh, deterministically shuffled game for 2..=4 players.
pub fn new_game(player_count: u8, seed: u64) -> Result<GameState, RuleError> {
    if !(2..=4).contains(&player_count) {
        return Err(RuleError::InvalidPlayerCount);
    }
    let mut rng = ChaCha8Rng::seed_from_u64(seed);

    let per_color = match player_count {
        2 => 4,
        3 => 5,
        _ => 7,
    };
    let mut bank = Tokens::default();
    for c in Color::ALL {
        *bank.get_mut(c.into()) = per_color;
    }
    bank.gold = 5;

    let cards = all_cards();
    let mut decks: [Vec<Card>; 3] = Default::default();
    for (i, deck) in decks.iter_mut().enumerate() {
        *deck = cards.iter().filter(|c| c.tier as usize == i + 1).cloned().collect();
        deck.shuffle(&mut rng);
    }
    let mut board: [Vec<Card>; 3] = Default::default();
    for (deck, row) in decks.iter_mut().zip(board.iter_mut()) {
        for _ in 0..4 {
            row.extend(deck.pop());
        }
    }

    let mut nobles = all_nobles();
    nobles.shuffle(&mut rng);
    nobles.truncate(player_count as usize + 1);

    Ok(GameState {
        config: GameConfig {
            player_count,
            seed,
            target_score: TARGET_SCORE,
        },
        players: (0..player_count).map(|i| PlayerState::new(PlayerId(i))).collect(),
        bank,
        decks,
        board,
        nobles,
        current: PlayerId(0),
        phase: Phase::Main,
        final_round: false,
        turn_count: 0,
        winners: Vec::new(),
    })
}

/// Apply `action` by `player`. Atomic: on `Err` the state is unchanged.
pub fn apply(
    _state: &mut GameState,
    _player: PlayerId,
    _action: Action,
) -> Result<Vec<Event>, RuleError> {
    Err(RuleError::WrongPhase) // TODO(green)
}

/// Check whether `action` would be accepted, without changing anything.
pub fn validate(state: &GameState, player: PlayerId, action: &Action) -> Result<(), RuleError> {
    let mut copy = state.clone();
    apply(&mut copy, player, action.clone()).map(|_| ())
}

/// Every action `player` may legally take right now (empty if not their turn).
pub fn legal_actions(_state: &GameState, _player: PlayerId) -> Vec<Action> {
    Vec::new() // TODO(green)
}
