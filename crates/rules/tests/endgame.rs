use casper_rules::*;

const P0: PlayerId = PlayerId(0);
const P1: PlayerId = PlayerId(1);
const P2: PlayerId = PlayerId(2);
use Color::*;

fn game(players: u8) -> GameState {
    new_game(players, 777).unwrap()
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

fn give_bonuses(g: &mut GameState, p: PlayerId, list: &[(Color, usize)]) {
    let mut id = 100;
    for &(c, n) in list {
        for _ in 0..n {
            g.players[p.0 as usize].purchased.push(card(id, c, 0));
            id += 1;
        }
    }
}

fn take3(g: &mut GameState, p: PlayerId, cs: &[Color]) -> Result<Vec<Event>, RuleError> {
    apply(
        g,
        p,
        Action::TakeThreeDifferent {
            colors: cs.to_vec(),
        },
    )
}

// ---------- discard ----------

#[test]
fn hand_limit_forces_discard_phase() {
    let mut g = game(4);
    g.players[0].tokens = Tokens {
        white: 3,
        blue: 3,
        green: 2,
        ..Default::default()
    }; // 8
    take3(&mut g, P0, &[Red, Black, Green]).unwrap(); // 11
    assert_eq!(g.phase, Phase::Discard);
    assert_eq!(g.current, P0, "turn does not pass until discard done");
    // other actions refused, other players refused
    assert_eq!(
        take3(&mut g, P0, &[White, Blue, Red]),
        Err(RuleError::WrongPhase)
    );
    assert_eq!(
        take3(&mut g, P1, &[White, Blue, Red]),
        Err(RuleError::NotYourTurn)
    );
    // wrong amounts refused
    let two = Tokens {
        white: 2,
        ..Default::default()
    };
    assert_eq!(
        apply(&mut g, P0, Action::DiscardTokens { tokens: two }),
        Err(RuleError::InvalidDiscard)
    );
    let none = Tokens::default();
    assert_eq!(
        apply(&mut g, P0, Action::DiscardTokens { tokens: none }),
        Err(RuleError::InvalidDiscard)
    );
    // tokens not held refused
    let nothave = Tokens {
        gold: 1,
        ..Default::default()
    };
    assert_eq!(
        apply(&mut g, P0, Action::DiscardTokens { tokens: nothave }),
        Err(RuleError::InvalidDiscard)
    );
    // correct discard returns to bank and ends turn
    let bank_white = g.bank.white;
    let ev = apply(
        &mut g,
        P0,
        Action::DiscardTokens {
            tokens: Tokens {
                white: 1,
                ..Default::default()
            },
        },
    )
    .unwrap();
    assert_eq!(g.players[0].tokens.total(), 10);
    assert_eq!(g.bank.white, bank_white + 1);
    assert_eq!(g.current, P1);
    assert_eq!(g.phase, Phase::Main);
    assert!(ev.iter().any(|e| matches!(e, Event::Discarded { .. })));
}

#[test]
fn can_discard_just_taken_token_and_gold() {
    let mut g = game(4);
    g.players[0].tokens = Tokens {
        white: 3,
        blue: 3,
        gold: 2,
        ..Default::default()
    };
    apply(&mut g, P0, Action::TakeTwoSame { color: Red }).unwrap(); // 10 -> exactly at limit, no discard
    assert_eq!(g.phase, Phase::Main);
    g.players[1].tokens = Tokens {
        white: 4,
        blue: 4,
        gold: 2,
        ..Default::default()
    };
    take3(&mut g, P1, &[Red, Green, Black]).unwrap(); // 13
    assert_eq!(g.phase, Phase::Discard);
    let t = Tokens {
        gold: 2,
        red: 1,
        ..Default::default()
    };
    apply(&mut g, P1, Action::DiscardTokens { tokens: t }).unwrap();
    assert_eq!(g.players[1].tokens.total(), 10);
}

#[test]
fn reserve_gold_can_push_over_limit() {
    let mut g = game(2);
    g.players[0].tokens = Tokens {
        white: 4,
        blue: 3,
        green: 3,
        ..Default::default()
    };
    let c = g.board[0][0].id;
    apply(&mut g, P0, Action::ReserveVisible { card: c }).unwrap();
    assert_eq!(g.phase, Phase::Discard);
}

#[test]
fn legal_actions_in_discard_phase_enumerate_exact_discards() {
    let mut g = game(2);
    g.players[0].tokens = Tokens {
        white: 4,
        blue: 4,
        green: 3,
        ..Default::default()
    }; // 11 after nothing
    g.phase = Phase::Discard;
    let acts = legal_actions(&g, P0);
    assert_eq!(acts.len(), 3);
    assert!(acts
        .iter()
        .all(|a| matches!(a, Action::DiscardTokens { .. })));
    for a in &acts {
        assert!(validate(&g, P0, a).is_ok());
    }
}

// ---------- nobles ----------

fn set_nobles(g: &mut GameState, reqs: &[[u8; 5]]) {
    g.nobles = reqs
        .iter()
        .enumerate()
        .map(|(i, r)| Noble {
            id: i as u8,
            name: format!("n{i}"),
            points: 3,
            requirement: *r,
        })
        .collect();
}

#[test]
fn single_qualifying_noble_visits_automatically() {
    let mut g = game(2);
    set_nobles(&mut g, &[[4, 4, 0, 0, 0], [0, 0, 4, 4, 0], [0, 0, 0, 0, 9]]);
    give_bonuses(&mut g, P0, &[(White, 4), (Blue, 4)]);
    let ev = take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    assert_eq!(g.players[0].nobles.len(), 1);
    assert_eq!(g.players[0].nobles[0].id, 0);
    assert_eq!(g.nobles.len(), 2);
    assert_eq!(g.players[0].prestige(), 3);
    assert_eq!(g.current, P1);
    assert!(ev
        .iter()
        .any(|e| matches!(e, Event::NobleVisited { noble: 0, .. })));
}

#[test]
fn noble_checked_only_after_action_including_purchase() {
    let mut g = game(2);
    set_nobles(&mut g, &[[2, 0, 0, 0, 0], [0, 0, 0, 0, 9], [0, 0, 0, 9, 0]]);
    give_bonuses(&mut g, P0, &[(White, 1)]);
    let id = 250;
    g.board[0][0] = card(id, White, 0);
    apply(&mut g, P0, Action::PurchaseVisible { card: id }).unwrap();
    assert_eq!(g.players[0].nobles.len(), 1);
}

#[test]
fn no_noble_when_requirement_not_met() {
    let mut g = game(2);
    set_nobles(&mut g, &[[4, 4, 0, 0, 0], [0, 0, 0, 9, 0], [0, 0, 0, 0, 9]]);
    give_bonuses(&mut g, P0, &[(White, 4), (Blue, 3)]);
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    assert!(g.players[0].nobles.is_empty());
}

#[test]
fn multiple_qualifying_nobles_require_choice_and_only_one_taken() {
    let mut g = game(2);
    set_nobles(&mut g, &[[3, 3, 0, 0, 0], [3, 0, 0, 0, 3], [0, 0, 0, 9, 0]]);
    give_bonuses(&mut g, P0, &[(White, 3), (Blue, 3), (Black, 3)]);
    let ev = take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    assert_eq!(
        g.phase,
        Phase::ChooseNoble {
            options: vec![0, 1]
        }
    );
    assert_eq!(g.current, P0);
    assert!(ev
        .iter()
        .any(|e| matches!(e, Event::NobleChoiceRequired { .. })));
    // Other actions refused; invalid choice refused
    assert_eq!(
        take3(&mut g, P0, &[White, Blue, Red]),
        Err(RuleError::WrongPhase)
    );
    assert_eq!(
        apply(&mut g, P0, Action::ChooseNoble { noble: 2 }),
        Err(RuleError::NobleNotAvailable)
    );
    let legal = legal_actions(&g, P0);
    assert_eq!(
        legal,
        vec![
            Action::ChooseNoble { noble: 0 },
            Action::ChooseNoble { noble: 1 }
        ]
    );
    apply(&mut g, P0, Action::ChooseNoble { noble: 1 }).unwrap();
    assert_eq!(g.players[0].nobles.len(), 1);
    assert_eq!(g.players[0].nobles[0].id, 1);
    assert_eq!(
        g.nobles.iter().map(|n| n.id).collect::<Vec<_>>(),
        vec![0, 2],
        "other noble stays"
    );
    assert_eq!(g.current, P1);
    assert_eq!(g.phase, Phase::Main);
}

#[test]
fn noble_check_happens_after_discard() {
    let mut g = game(2);
    set_nobles(&mut g, &[[3, 3, 0, 0, 0], [0, 0, 0, 9, 0], [0, 0, 0, 0, 9]]);
    give_bonuses(&mut g, P0, &[(White, 3), (Blue, 3)]);
    g.players[0].tokens = Tokens {
        white: 4,
        blue: 4,
        green: 2,
        ..Default::default()
    };
    take3(&mut g, P0, &[Red, Black, Green]).unwrap();
    assert_eq!(g.phase, Phase::Discard);
    assert!(g.players[0].nobles.is_empty());
    apply(
        &mut g,
        P0,
        Action::DiscardTokens {
            tokens: Tokens {
                white: 3,
                ..Default::default()
            },
        },
    )
    .unwrap();
    assert_eq!(g.players[0].nobles.len(), 1);
}

#[test]
fn noble_taken_by_one_player_is_gone_for_others() {
    let mut g = game(2);
    set_nobles(&mut g, &[[0, 0, 0, 0, 3], [0, 0, 0, 9, 0], [0, 0, 9, 0, 0]]);
    give_bonuses(&mut g, P0, &[(Black, 3)]);
    give_bonuses(&mut g, P1, &[(Black, 3)]);
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    take3(&mut g, P1, &[White, Blue, Red]).unwrap();
    assert!(g.players[1].nobles.is_empty());
}

// ---------- end of game ----------

fn bump_prestige(g: &mut GameState, p: PlayerId, pts: u8) {
    g.players[p.0 as usize]
        .purchased
        .push(card(150 + p.0, Red, pts));
}

#[test]
fn reaching_fifteen_triggers_final_round_and_play_completes() {
    let mut g = game(3);
    set_nobles(
        &mut g,
        &[
            [0, 0, 0, 9, 0],
            [0, 0, 9, 0, 0],
            [0, 9, 0, 0, 0],
            [9, 0, 0, 0, 0],
        ],
    );
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    bump_prestige(&mut g, P1, 15);
    let ev = take3(&mut g, P1, &[White, Blue, Red]).unwrap();
    assert!(g.final_round);
    assert!(ev
        .iter()
        .any(|e| matches!(e, Event::FinalRoundTriggered { player } if *player == P1)));
    assert_eq!(g.current, P2, "round continues");
    take3(&mut g, P2, &[White, Blue, Red]).unwrap();
    assert_eq!(g.phase, Phase::GameOver, "P2 was last seat -> equal turns");
    assert_eq!(g.winners, vec![P1]);
}

#[test]
fn trigger_by_first_seat_gives_everyone_else_a_last_turn() {
    let mut g = game(3);
    bump_prestige(&mut g, P0, 16);
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    assert!(g.final_round);
    take3(&mut g, P1, &[White, Blue, Red]).unwrap();
    assert_ne!(g.phase, Phase::GameOver);
    let ev = take3(&mut g, P2, &[White, Blue, Red]).unwrap();
    assert_eq!(g.phase, Phase::GameOver);
    assert!(ev.iter().any(|e| matches!(e, Event::GameEnded { .. })));
    assert_eq!(g.winners, vec![P0]);
}

#[test]
fn later_player_can_overtake_in_final_round() {
    let mut g = game(2);
    bump_prestige(&mut g, P0, 15);
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    bump_prestige(&mut g, P1, 20);
    take3(&mut g, P1, &[White, Blue, Red]).unwrap();
    assert_eq!(g.phase, Phase::GameOver);
    assert_eq!(g.winners, vec![P1]);
}

#[test]
fn tie_break_fewest_purchased_cards() {
    let mut g = game(2);
    bump_prestige(&mut g, P0, 15);
    // P1 reaches 15 with more cards
    g.players[1].purchased = vec![card(160, Red, 5), card(161, Red, 5), card(162, Red, 5)];
    g.players[0].purchased = vec![card(163, Red, 8), card(164, Red, 7)];
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    take3(&mut g, P1, &[White, Blue, Red]).unwrap();
    assert_eq!(g.winners, vec![P0]);
}

#[test]
fn full_tie_is_shared_win() {
    let mut g = game(2);
    g.players[0].purchased = vec![card(163, Red, 8), card(164, Red, 7)];
    g.players[1].purchased = vec![card(165, Red, 15)];
    g.players[1].purchased.push(card(166, Red, 0));
    // equal prestige, equal card count
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    take3(&mut g, P1, &[White, Blue, Red]).unwrap();
    assert_eq!(g.winners, vec![P0, P1]);
}

#[test]
fn nobles_count_toward_prestige_and_trigger() {
    let mut g = game(2);
    set_nobles(&mut g, &[[0, 0, 0, 0, 1], [0, 0, 0, 9, 0], [0, 0, 9, 0, 0]]);
    g.players[0].purchased = vec![card(170, Red, 12), card(171, Black, 0)];
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    assert_eq!(g.players[0].prestige(), 15);
    assert!(g.final_round);
}

#[test]
fn game_over_rejects_everything() {
    let mut g = game(2);
    bump_prestige(&mut g, P0, 15);
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    take3(&mut g, P1, &[White, Blue, Red]).unwrap();
    assert_eq!(
        take3(&mut g, P0, &[White, Blue, Red]),
        Err(RuleError::GameOver)
    );
    assert!(legal_actions(&g, P0).is_empty());
}

#[test]
fn pass_counts_as_a_turn_in_final_round() {
    let mut g = game(2);
    bump_prestige(&mut g, P0, 15);
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    g.bank = Tokens::default();
    g.board = Default::default();
    g.decks = Default::default();
    g.players[1].reserved = (0..3)
        .map(|i| ReservedCard {
            card: Card {
                id: 210 + i,
                tier: 3,
                bonus: Red,
                points: 5,
                cost: [0, 0, 0, 0, 7],
            },
            public: true,
        })
        .collect();
    apply(&mut g, P1, Action::Pass).unwrap();
    assert_eq!(g.phase, Phase::GameOver);
}

// ---------- hidden information ----------

#[test]
fn public_view_hides_decks_and_opponent_hidden_reserves() {
    let mut g = game(2);
    apply(&mut g, P0, Action::ReserveDeck { tier: 2 }).unwrap(); // hidden reserve for P0
    apply(&mut g, P1, Action::ReserveDeck { tier: 3 }).unwrap(); // hidden reserve for P1
    g.current = P0;
    let visible_id = g.board[0][1].id;
    apply(&mut g, P0, Action::ReserveVisible { card: visible_id }).unwrap(); // public reserve

    let v = public_view(&g, Some(P1));
    assert_eq!(
        v.deck_counts,
        [g.decks[0].len(), g.decks[1].len(), g.decks[2].len()]
    );
    assert_eq!(v.players[0].reserved.len(), 2);
    assert_eq!(
        v.players[0].reserved[0].card, None,
        "P0's blind reserve hidden from P1"
    );
    assert_eq!(v.players[0].reserved[0].tier, 2);
    assert_eq!(
        v.players[0].reserved[1].card.as_ref().unwrap().id,
        visible_id
    );
    assert!(
        v.players[1].reserved[0].card.is_some(),
        "own reserve visible"
    );

    let own = public_view(&g, Some(P0));
    assert!(own.players[0].reserved.iter().all(|r| r.card.is_some()));
    assert_eq!(own.players[1].reserved[0].card, None);

    let spectator = public_view(&g, None);
    assert_eq!(spectator.players[0].reserved[0].card, None);

    // Serialized view never leaks deck order or hidden cards.
    let json = serde_json::to_string(&v).unwrap();
    assert!(!json.contains("\"decks\""));
    let hidden = g.players[0].reserved[0].card.clone();
    let needle = format!("\"id\":{},\"tier\":{}", hidden.id, hidden.tier);
    if !v.board.iter().flatten().any(|c| c.id == hidden.id) {
        assert!(!json.contains(&needle), "hidden card leaked: {needle}");
    }
}

// ---------- whole-game fuzz ----------

/// Deterministic pseudo-random player that picks legal actions; checks
/// invariants every step and that every game terminates.
#[test]
fn random_playouts_terminate_and_conserve_tokens() {
    for players in 2..=4u8 {
        for seed in 0..40u64 {
            let mut g = new_game(players, seed).unwrap();
            let per = g.bank.white;
            let mut lcg = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            let mut steps = 0;
            while g.phase != Phase::GameOver {
                steps += 1;
                assert!(
                    steps < 5000,
                    "game did not terminate (p={players}, seed={seed})"
                );
                let acts = legal_actions(&g, g.current);
                assert!(!acts.is_empty());
                lcg = lcg
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1442695040888963407);
                // Prefer purchases to make games finish.
                let buys: Vec<_> = acts
                    .iter()
                    .filter(|a| {
                        matches!(
                            a,
                            Action::PurchaseVisible { .. } | Action::PurchaseReserved { .. }
                        )
                    })
                    .collect();
                let pick = if !buys.is_empty() && (lcg >> 33) % 4 != 0 {
                    buys[(lcg >> 40) as usize % buys.len()].clone()
                } else {
                    acts[(lcg >> 40) as usize % acts.len()].clone()
                };
                let cur = g.current;
                apply(&mut g, cur, pick).unwrap();
                for c in Color::ALL {
                    let total =
                        g.bank.color(c) + g.players.iter().map(|p| p.tokens.color(c)).sum::<u8>();
                    assert_eq!(total, per, "color conserved");
                }
                let gold = g.bank.gold + g.players.iter().map(|p| p.tokens.gold).sum::<u8>();
                assert_eq!(gold, 5);
                assert!(g.players.iter().all(|p| p.reserved.len() <= 3));
                let cards: usize = g.decks.iter().map(|d| d.len()).sum::<usize>()
                    + g.board.iter().map(|d| d.len()).sum::<usize>()
                    + g.players
                        .iter()
                        .map(|p| p.purchased.len() + p.reserved.len())
                        .sum::<usize>();
                assert_eq!(cards, 90);
                if g.phase == Phase::Main {
                    assert!(g.players[g.current.0 as usize].tokens.total() <= 10);
                }
            }
            assert!(!g.winners.is_empty());
            assert_eq!(g.turn_count % players as u32, 0, "equal number of turns");
        }
    }
}

#[test]
fn full_round_of_passes_ends_the_game() {
    let mut g = game(2);
    g.bank = Tokens::default();
    g.board = Default::default();
    g.decks = Default::default();
    for pl in &mut g.players {
        pl.reserved = (0..3)
            .map(|i| ReservedCard {
                card: Card {
                    id: 210 + i,
                    tier: 3,
                    bonus: Red,
                    points: 5,
                    cost: [0, 0, 0, 0, 7],
                },
                public: true,
            })
            .collect();
    }
    g.players[1].purchased = vec![card(180, Red, 2)];
    apply(&mut g, P0, Action::Pass).unwrap();
    assert_eq!(g.phase, Phase::Main);
    apply(&mut g, P1, Action::Pass).unwrap();
    assert_eq!(g.phase, Phase::GameOver);
    assert_eq!(g.winners, vec![P1]);
}

#[test]
fn a_real_move_resets_the_pass_counter() {
    let mut g = game(2);
    g.consecutive_passes = 1;
    take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    assert_eq!(g.consecutive_passes, 0);
}
