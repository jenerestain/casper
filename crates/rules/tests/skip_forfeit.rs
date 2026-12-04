//! `skip_turn` (absent / idle player) and `forfeit` (player left for good).

use casper_rules::*;
use Color::*;

const P0: PlayerId = PlayerId(0);
const P1: PlayerId = PlayerId(1);
const P2: PlayerId = PlayerId(2);

fn game(players: u8) -> GameState {
    new_game(players, 4242).unwrap()
}

fn card(id: u8, bonus: Color, points: u8) -> Card {
    Card {
        id,
        tier: 1,
        bonus,
        points,
        cost: [0; 5],
    }
}

fn bank_plus_hands(g: &GameState) -> u32 {
    g.bank.total() + g.players.iter().map(|p| p.tokens.total()).sum::<u32>()
}

// ---------- Tokens::total ----------

#[test]
fn token_total_does_not_overflow() {
    let t = Tokens {
        white: 255,
        blue: 255,
        green: 255,
        red: 255,
        black: 255,
        gold: 255,
    };
    assert_eq!(t.total(), 1530u32);
}

#[test]
fn absurd_discard_is_rejected_not_a_panic() {
    let mut g = game(2);
    g.players[0].tokens = Tokens {
        white: 8,
        blue: 3,
        ..Default::default()
    };
    g.phase = Phase::Discard;
    let huge = Tokens {
        white: 255,
        blue: 255,
        green: 255,
        red: 255,
        ..Default::default()
    };
    assert_eq!(
        apply(&mut g, P0, Action::DiscardTokens { tokens: huge }),
        Err(RuleError::InvalidDiscard)
    );
}

// ---------- skip_turn ----------

#[test]
fn skip_in_main_phase_ends_turn_and_changes_no_tokens() {
    let mut g = game(3);
    g.players[0].tokens = Tokens {
        red: 2,
        gold: 1,
        ..Default::default()
    };
    let before_p = g.players[0].tokens;
    let before_bank = g.bank;
    let before_passes = g.consecutive_passes;
    let ev = skip_turn(&mut g, P0).unwrap();
    assert_eq!(g.players[0].tokens, before_p);
    assert_eq!(g.bank, before_bank);
    assert_eq!(g.current, P1);
    assert_eq!(g.phase, Phase::Main);
    assert_eq!(g.turn_count, 1);
    assert_eq!(g.consecutive_passes, before_passes, "a skip is not a pass");
    assert_eq!(
        ev,
        vec![
            Event::Skipped { player: P0 },
            Event::TurnStarted { player: P1 }
        ]
    );
}

#[test]
fn skip_rejects_wrong_seat_and_finished_game_atomically() {
    let mut g = game(2);
    let snap = g.clone();
    assert_eq!(skip_turn(&mut g, P1), Err(RuleError::NotYourTurn));
    assert_eq!(skip_turn(&mut g, PlayerId(9)), Err(RuleError::NotYourTurn));
    assert_eq!(g, snap);
    g.phase = Phase::GameOver;
    assert_eq!(skip_turn(&mut g, P0), Err(RuleError::GameOver));
}

#[test]
fn skip_pending_discard_returns_excess_gold_last() {
    let mut g = game(2);
    g.players[0].tokens = Tokens {
        white: 1,
        gold: 10,
        ..Default::default()
    }; // 11 -> 1 over
    g.bank.white -= 1;
    g.bank.gold -= 5; // keep things plausible
    g.phase = Phase::Discard;
    let total = bank_plus_hands(&g);
    skip_turn(&mut g, P0).unwrap();
    assert_eq!(
        g.players[0].tokens,
        Tokens {
            gold: 10,
            ..Default::default()
        },
        "the white goes before any gold"
    );
    assert_eq!(bank_plus_hands(&g), total, "tokens are conserved");
    assert_eq!(g.current, P1);

    // only gold left to give back
    let mut g = game(2);
    g.players[0].tokens = Tokens {
        gold: 12,
        ..Default::default()
    };
    g.phase = Phase::Discard;
    skip_turn(&mut g, P0).unwrap();
    assert_eq!(g.players[0].tokens.gold, 10);
    assert_eq!(g.current, P1);
}

#[test]
fn skip_pending_noble_choice_takes_first_option() {
    let mut g = game(2);
    let options: Vec<NobleId> = g.nobles.iter().map(|n| n.id).take(2).collect();
    g.phase = Phase::ChooseNoble {
        options: options.clone(),
    };
    skip_turn(&mut g, P0).unwrap();
    assert_eq!(g.players[0].nobles.len(), 1);
    assert_eq!(g.players[0].nobles[0].id, options[0]);
    assert_eq!(g.current, P1);
    assert_eq!(g.phase, Phase::Main);
}

#[test]
fn skip_discard_then_noble_choice_resolves_in_one_call() {
    let mut g = game(2);
    // P0 qualifies for every noble (cheat the bonuses) and is over the hand limit.
    g.nobles.truncate(3);
    let mut id = 100;
    for c in Color::ALL {
        for _ in 0..4 {
            g.players[0].purchased.push(card(id, c, 0));
            id += 1;
        }
    }
    g.players[0].tokens = Tokens {
        white: 11,
        ..Default::default()
    };
    g.phase = Phase::Discard;
    skip_turn(&mut g, P0).unwrap();
    assert_eq!(g.players[0].tokens.total(), 10);
    assert_eq!(g.players[0].nobles.len(), 1);
    assert_eq!(g.current, P1, "no half-finished turn is left behind");
    assert_eq!(g.phase, Phase::Main);
}

#[test]
fn skipping_the_last_seat_of_the_final_round_ends_the_game() {
    let mut g = game(2);
    g.players[0].purchased.push(card(100, White, 15));
    g.final_round = true;
    g.current = P1;
    let ev = skip_turn(&mut g, P1).unwrap();
    assert_eq!(g.phase, Phase::GameOver);
    assert_eq!(g.winners, vec![P0]);
    assert!(matches!(ev.last(), Some(Event::GameEnded { .. })));
}

// ---------- forfeit ----------

#[test]
fn forfeit_returns_tokens_and_drops_reserved_cards() {
    let mut g = game(3);
    let t = Tokens {
        white: 2,
        red: 1,
        gold: 1,
        ..Default::default()
    };
    g.players[1].tokens = t;
    g.bank.sub(&t);
    let reserved = g.board[0][0].clone();
    g.players[1].reserved.push(ReservedCard {
        card: reserved.clone(),
        public: false,
    });
    let total = bank_plus_hands(&g);
    let bank_before = g.bank;
    let ev = forfeit(&mut g, P1).unwrap();
    assert!(g.players[1].forfeited);
    assert_eq!(g.players[1].tokens, Tokens::default());
    assert!(g.players[1].reserved.is_empty());
    let mut expect = bank_before;
    expect.add(&t);
    assert_eq!(g.bank, expect);
    assert_eq!(bank_plus_hands(&g), total);
    assert_eq!(g.current, P0, "it was not seat 1's turn");
    assert!(ev.contains(&Event::Forfeited { player: P1 }));
    assert_eq!(g.phase, Phase::Main);
}

#[test]
fn forfeit_twice_or_unknown_seat_is_an_error() {
    let mut g = game(3);
    forfeit(&mut g, P2).unwrap();
    assert_eq!(forfeit(&mut g, P2), Err(RuleError::AlreadyForfeited));
    assert_eq!(forfeit(&mut g, PlayerId(7)), Err(RuleError::NotYourTurn));
}

#[test]
fn forfeit_of_the_current_player_hands_the_turn_on() {
    let mut g = game(3);
    g.players[0].tokens = Tokens {
        white: 11,
        ..Default::default()
    };
    g.phase = Phase::Discard; // mid-turn, stuck in a discard
    forfeit(&mut g, P0).unwrap();
    assert_eq!(g.current, P1);
    assert_eq!(g.phase, Phase::Main);
    assert_eq!(g.players[0].tokens, Tokens::default());
}

#[test]
fn turn_order_skips_forfeited_seats_permanently() {
    let mut g = game(3);
    forfeit(&mut g, P1).unwrap();
    apply(
        &mut g,
        P0,
        Action::TakeThreeDifferent {
            colors: vec![White, Blue, Green],
        },
    )
    .unwrap();
    assert_eq!(g.current, P2);
    apply(
        &mut g,
        P2,
        Action::TakeThreeDifferent {
            colors: vec![Red, Black, White],
        },
    )
    .unwrap();
    assert_eq!(g.current, P0);
    assert_eq!(
        apply(&mut g, P1, Action::Pass),
        Err(RuleError::NotYourTurn),
        "a forfeited seat can never act"
    );
    assert!(legal_actions(&g, P1).is_empty());
    assert_eq!(skip_turn(&mut g, P1), Err(RuleError::NotYourTurn));
}

#[test]
fn last_player_standing_wins_immediately() {
    let mut g = game(3);
    g.players[1].purchased.push(card(100, Red, 9)); // forfeiter is ahead: irrelevant
    forfeit(&mut g, P1).unwrap();
    assert_ne!(g.phase, Phase::GameOver);
    let ev = forfeit(&mut g, P0).unwrap();
    assert_eq!(g.phase, Phase::GameOver);
    assert_eq!(g.winners, vec![P2]);
    assert!(matches!(ev.last(), Some(Event::GameEnded { winners }) if winners == &vec![P2]));
}

#[test]
fn two_player_forfeit_ends_the_game() {
    let mut g = game(2);
    forfeit(&mut g, P0).unwrap();
    assert_eq!(g.phase, Phase::GameOver);
    assert_eq!(g.winners, vec![P1]);
    assert_eq!(forfeit(&mut g, P1), Err(RuleError::GameOver));
}

#[test]
fn everyone_forfeited_means_no_winner() {
    let mut g = game(2);
    g.players[1].forfeited = true; // data fix-up path: nobody active
    g.players[0].forfeited = false;
    forfeit(&mut g, P0).unwrap();
    assert_eq!(g.phase, Phase::GameOver);
    assert!(g.winners.is_empty());
}

#[test]
fn forfeited_player_is_excluded_from_winners_even_when_ahead() {
    let mut g = game(3);
    g.players[1].purchased.push(card(100, Red, 20));
    forfeit(&mut g, P1).unwrap();
    g.players[0].purchased.push(card(101, White, 15));
    apply(
        &mut g,
        P0,
        Action::TakeThreeDifferent {
            colors: vec![White, Blue, Green],
        },
    )
    .unwrap(); // triggers the final round
    assert!(g.final_round);
    assert_eq!(g.current, P2);
    apply(
        &mut g,
        P2,
        Action::TakeThreeDifferent {
            colors: vec![Red, Black, White],
        },
    )
    .unwrap();
    assert_eq!(g.phase, Phase::GameOver);
    assert_eq!(g.winners, vec![P0]);
}

#[test]
fn forfeiting_the_last_seat_of_the_final_round_completes_the_round() {
    let mut g = game(3);
    g.players[0].purchased.push(card(100, White, 16));
    g.final_round = true;
    g.current = P2;
    forfeit(&mut g, P2).unwrap();
    assert_eq!(g.phase, Phase::GameOver);
    assert_eq!(g.winners, vec![P0]);
}

#[test]
fn forfeiter_cannot_trigger_the_final_round() {
    let mut g = game(3);
    g.players[0].purchased.push(card(100, White, 16));
    forfeit(&mut g, P0).unwrap(); // current seat forfeits while above the target
    assert!(!g.final_round);
    assert_eq!(g.current, P1);
}

#[test]
fn stalemate_counts_only_active_players() {
    let mut g = game(3);
    forfeit(&mut g, P2).unwrap();
    g.bank = Tokens::default();
    g.board = Default::default();
    g.decks = Default::default();
    apply(&mut g, P0, Action::Pass).unwrap();
    assert_ne!(g.phase, Phase::GameOver);
    apply(&mut g, P1, Action::Pass).unwrap();
    assert_eq!(g.phase, Phase::GameOver, "two active players both passed");
}

#[test]
fn old_saved_states_without_forfeited_still_load() {
    let g = game(2);
    let mut v = serde_json::to_value(&g).unwrap();
    for p in v["players"].as_array_mut().unwrap() {
        p.as_object_mut().unwrap().remove("forfeited");
    }
    let back: GameState = serde_json::from_value(v).unwrap();
    assert_eq!(back, g);
}
