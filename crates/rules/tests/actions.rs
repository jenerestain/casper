use casper_rules::*;

const P0: PlayerId = PlayerId(0);
const P1: PlayerId = PlayerId(1);
use Color::*;

fn game(players: u8) -> GameState {
    new_game(players, 12345).unwrap()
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

/// Custom card helper; the card is placed into slot 0 of its tier's board row.
fn put_on_board(g: &mut GameState, tier: u8, bonus: Color, points: u8, cost: [u8; 5]) -> CardId {
    let id = 200 + g.board.iter().map(|r| r.len()).sum::<usize>() as u8 + tier;
    let card = Card {
        id,
        tier,
        bonus,
        points,
        cost,
    };
    g.board[tier as usize - 1][0] = card;
    id
}

// ---------- turn order ----------

#[test]
fn only_current_player_may_act() {
    let mut g = game(2);
    assert_eq!(
        take3(&mut g, P1, &[White, Blue, Green]),
        Err(RuleError::NotYourTurn)
    );
}

#[test]
fn turn_advances_and_wraps() {
    let mut g = game(3);
    take3(&mut g, P0, &[White, Blue, Green]).unwrap();
    assert_eq!(g.current, PlayerId(1));
    take3(&mut g, PlayerId(1), &[White, Blue, Green]).unwrap();
    take3(&mut g, PlayerId(2), &[White, Blue, Green]).unwrap();
    assert_eq!(g.current, P0);
    assert_eq!(g.turn_count, 3);
}

// ---------- take three different ----------

#[test]
fn take_three_different_moves_tokens() {
    let mut g = game(4);
    let ev = take3(&mut g, P0, &[White, Blue, Red]).unwrap();
    assert_eq!(g.bank.white, 6);
    assert_eq!(g.bank.blue, 6);
    assert_eq!(g.bank.red, 6);
    assert_eq!(g.bank.green, 7);
    assert_eq!(g.players[0].tokens.total(), 3);
    assert!(ev
        .iter()
        .any(|e| matches!(e, Event::TookTokens { player, .. } if *player == P0)));
}

#[test]
fn take_three_rejects_duplicates_too_many_and_empty() {
    let mut g = game(4);
    assert_eq!(
        take3(&mut g, P0, &[White, White, Blue]),
        Err(RuleError::DuplicateColors)
    );
    assert_eq!(
        take3(&mut g, P0, &[White, Blue, Red, Green]),
        Err(RuleError::TooManyColors)
    );
    assert_eq!(take3(&mut g, P0, &[]), Err(RuleError::NoColorsChosen));
}

#[test]
fn take_fewer_than_three_rejected_when_three_available() {
    let mut g = game(4);
    assert_eq!(
        take3(&mut g, P0, &[White, Blue]),
        Err(RuleError::MustTakeThreeIfAvailable)
    );
    assert_eq!(
        take3(&mut g, P0, &[White]),
        Err(RuleError::MustTakeThreeIfAvailable)
    );
}

#[test]
fn take_fewer_allowed_only_when_fewer_colors_available() {
    let mut g = game(4);
    g.bank.green = 0;
    g.bank.red = 0;
    g.bank.black = 0; // only white & blue left
    assert!(take3(&mut g, P0, &[White, Blue]).is_ok());
    let mut g2 = game(4);
    g2.bank.green = 0;
    g2.bank.red = 0;
    g2.bank.black = 0;
    assert!(take3(&mut g2, P0, &[White]).is_ok());
    // cannot take an empty color
    let mut g3 = game(4);
    g3.bank.green = 0;
    assert_eq!(
        take3(&mut g3, P0, &[White, Blue, Green]),
        Err(RuleError::ColorUnavailable)
    );
}

#[test]
fn cannot_take_gold_via_take_actions() {
    // Gold is not a Color, so it is unrepresentable; this documents that the bank keeps its gold.
    let mut g = game(2);
    take3(&mut g, P0, &[White, Blue, Green]).unwrap();
    assert_eq!(g.bank.gold, 5);
}

// ---------- take two same ----------

#[test]
fn take_two_requires_four_in_pile() {
    let mut g = game(2); // piles of 4
    apply(&mut g, P0, Action::TakeTwoSame { color: White }).unwrap();
    assert_eq!(g.bank.white, 2);
    assert_eq!(g.players[0].tokens.white, 2);
    // pile now 2: cannot take two again
    assert_eq!(
        apply(&mut g, P1, Action::TakeTwoSame { color: White }),
        Err(RuleError::PileTooSmallForTwo)
    );
    // pile of exactly 3 also refused
    g.bank.blue = 3;
    assert_eq!(
        apply(&mut g, P1, Action::TakeTwoSame { color: Blue }),
        Err(RuleError::PileTooSmallForTwo)
    );
}

// ---------- reserve ----------

#[test]
fn reserve_visible_gives_gold_and_refills() {
    let mut g = game(2);
    let target = g.board[1][2].clone();
    let top = g.decks[1].last().unwrap().clone();
    let ev = apply(&mut g, P0, Action::ReserveVisible { card: target.id }).unwrap();
    assert_eq!(g.players[0].tokens.gold, 1);
    assert_eq!(g.bank.gold, 4);
    assert_eq!(g.players[0].reserved.len(), 1);
    assert!(g.players[0].reserved[0].public);
    assert_eq!(g.players[0].reserved[0].card, target);
    assert_eq!(g.board[1].len(), 4);
    assert_eq!(
        g.board[1][2], top,
        "refilled in the same slot from the deck top"
    );
    assert!(ev
        .iter()
        .any(|e| matches!(e, Event::CardRevealed { tier: 2, .. })));
}

#[test]
fn reserve_deck_is_hidden_and_takes_top() {
    let mut g = game(2);
    let top = g.decks[2].last().unwrap().clone();
    let n = g.decks[2].len();
    let ev = apply(&mut g, P0, Action::ReserveDeck { tier: 3 }).unwrap();
    assert_eq!(g.decks[2].len(), n - 1);
    assert_eq!(g.players[0].reserved[0].card, top);
    assert!(!g.players[0].reserved[0].public);
    assert_eq!(g.board[2].len(), 4);
    // opponent's redaction hides which card
    let reserved = ev
        .iter()
        .find(|e| matches!(e, Event::Reserved { .. }))
        .unwrap();
    match reserved.redact(Some(P1)) {
        Event::Reserved { card, .. } => assert_eq!(card, None),
        _ => unreachable!(),
    }
    match reserved.redact(Some(P0)) {
        Event::Reserved { card, .. } => assert_eq!(card, Some(top.id)),
        _ => unreachable!(),
    }
}

#[test]
fn reserve_without_gold_available_still_reserves() {
    let mut g = game(2);
    g.bank.gold = 0;
    let c = g.board[0][0].id;
    apply(&mut g, P0, Action::ReserveVisible { card: c }).unwrap();
    assert_eq!(g.players[0].tokens.gold, 0);
    assert_eq!(g.players[0].reserved.len(), 1);
}

#[test]
fn reserve_limit_is_three() {
    let mut g = game(2);
    for i in 0..3 {
        // alternate players so each reserves; use P0 repeatedly by passing turn manually
        g.current = P0;
        let c = g.board[0][0].id;
        apply(&mut g, P0, Action::ReserveVisible { card: c }).unwrap();
        assert_eq!(g.players[0].reserved.len(), i + 1);
    }
    g.current = P0;
    let c = g.board[0][0].id;
    assert_eq!(
        apply(&mut g, P0, Action::ReserveVisible { card: c }),
        Err(RuleError::ReserveLimitReached)
    );
    assert_eq!(
        apply(&mut g, P0, Action::ReserveDeck { tier: 1 }),
        Err(RuleError::ReserveLimitReached)
    );
}

#[test]
fn reserve_errors() {
    let mut g = game(2);
    assert_eq!(
        apply(&mut g, P0, Action::ReserveVisible { card: 250 }),
        Err(RuleError::CardNotFound)
    );
    assert_eq!(
        apply(&mut g, P0, Action::ReserveDeck { tier: 4 }),
        Err(RuleError::InvalidTier)
    );
    assert_eq!(
        apply(&mut g, P0, Action::ReserveDeck { tier: 0 }),
        Err(RuleError::InvalidTier)
    );
    g.decks[0].clear();
    assert_eq!(
        apply(&mut g, P0, Action::ReserveDeck { tier: 1 }),
        Err(RuleError::DeckEmpty)
    );
}

#[test]
fn empty_deck_leaves_slot_removed() {
    let mut g = game(2);
    g.decks[0].clear();
    let c = g.board[0][1].id;
    apply(&mut g, P0, Action::ReserveVisible { card: c }).unwrap();
    assert_eq!(g.board[0].len(), 3);
}

// ---------- purchase ----------

#[test]
fn purchase_pays_tokens_returns_them_to_bank() {
    let mut g = game(2);
    let id = put_on_board(&mut g, 1, Green, 1, [2, 1, 0, 0, 0]);
    g.players[0].tokens = Tokens {
        white: 2,
        blue: 1,
        red: 1,
        ..Default::default()
    };
    g.bank = Tokens {
        white: 2,
        blue: 3,
        red: 3,
        green: 4,
        black: 4,
        gold: 5,
    };
    let top = g.decks[0].last().unwrap().clone();
    let ev = apply(&mut g, P0, Action::PurchaseVisible { card: id }).unwrap();
    let p = &g.players[0];
    assert_eq!(
        p.tokens,
        Tokens {
            red: 1,
            ..Default::default()
        }
    );
    assert_eq!(g.bank.white, 4);
    assert_eq!(g.bank.blue, 4);
    assert_eq!(p.purchased.len(), 1);
    assert_eq!(p.prestige(), 1);
    assert_eq!(g.board[0][0], top);
    assert!(ev
        .iter()
        .any(|e| matches!(e, Event::Purchased { card, .. } if *card == id)));
}

#[test]
fn bonuses_discount_the_cost() {
    let mut g = game(2);
    // player owns two white and one blue card
    let mk = |bonus| Card {
        id: 0,
        tier: 1,
        bonus,
        points: 0,
        cost: [0; 5],
    };
    g.players[0].purchased = vec![mk(White), mk(White), mk(Blue)];
    let id = put_on_board(&mut g, 2, Red, 2, [3, 1, 0, 0, 2]);
    g.players[0].tokens = Tokens {
        white: 1,
        black: 2,
        ..Default::default()
    };
    // needs W1 (3-2), U0, K2 -> affordable exactly
    apply(&mut g, P0, Action::PurchaseVisible { card: id }).unwrap();
    assert_eq!(g.players[0].tokens.total(), 0);
}

#[test]
fn gold_is_wildcard_only_for_shortfall() {
    let mut g = game(2);
    let id = put_on_board(&mut g, 1, Black, 0, [2, 2, 0, 0, 0]);
    g.players[0].tokens = Tokens {
        white: 2,
        blue: 1,
        gold: 2,
        ..Default::default()
    };
    g.bank = Tokens {
        gold: 3,
        ..Default::default()
    };
    let ev = apply(&mut g, P0, Action::PurchaseVisible { card: id }).unwrap();
    assert_eq!(
        g.players[0].tokens,
        Tokens {
            gold: 1,
            ..Default::default()
        }
    );
    assert_eq!(g.bank.gold, 4);
    let pay = ev
        .iter()
        .find_map(|e| match e {
            Event::Purchased { payment, .. } => Some(*payment),
            _ => None,
        })
        .unwrap();
    assert_eq!(
        pay,
        Tokens {
            white: 2,
            blue: 1,
            gold: 1,
            ..Default::default()
        }
    );
}

#[test]
fn cannot_afford_is_rejected_and_state_untouched() {
    let mut g = game(2);
    let id = put_on_board(&mut g, 3, White, 4, [0, 0, 0, 7, 0]);
    g.players[0].tokens = Tokens {
        red: 5,
        gold: 1,
        ..Default::default()
    };
    let before = g.clone();
    assert_eq!(
        apply(&mut g, P0, Action::PurchaseVisible { card: id }),
        Err(RuleError::CannotAfford)
    );
    assert_eq!(g, before);
}

#[test]
fn purchase_from_reserve() {
    let mut g = game(2);
    let card = Card {
        id: 201,
        tier: 2,
        bonus: Blue,
        points: 2,
        cost: [0, 0, 2, 0, 0],
    };
    g.players[0].reserved.push(ReservedCard {
        card,
        public: false,
    });
    g.players[0].tokens = Tokens {
        green: 2,
        ..Default::default()
    };
    apply(&mut g, P0, Action::PurchaseReserved { card: 201 }).unwrap();
    assert!(g.players[0].reserved.is_empty());
    assert_eq!(g.players[0].purchased.len(), 1);
    assert_eq!(g.bank.green, 6, "returned to supply (2p bank started at 4)");
}

#[test]
fn cannot_buy_other_players_reserved_or_missing_card() {
    let mut g = game(2);
    let card = Card {
        id: 201,
        tier: 1,
        bonus: Blue,
        points: 0,
        cost: [0; 5],
    };
    g.players[1]
        .reserved
        .push(ReservedCard { card, public: true });
    assert_eq!(
        apply(&mut g, P0, Action::PurchaseReserved { card: 201 }),
        Err(RuleError::CardNotFound)
    );
    assert_eq!(
        apply(&mut g, P0, Action::PurchaseVisible { card: 201 }),
        Err(RuleError::CardNotFound)
    );
}

#[test]
fn free_card_can_be_bought() {
    let mut g = game(2);
    let id = put_on_board(&mut g, 1, Red, 0, [1, 0, 0, 0, 0]);
    g.players[0].purchased = vec![Card {
        id: 0,
        tier: 1,
        bonus: White,
        points: 0,
        cost: [0; 5],
    }];
    assert!(apply(&mut g, P0, Action::PurchaseVisible { card: id }).is_ok());
}

// ---------- phases / legality helpers ----------

#[test]
fn wrong_phase_actions_rejected() {
    let mut g = game(2);
    assert_eq!(
        apply(
            &mut g,
            P0,
            Action::DiscardTokens {
                tokens: Tokens::default()
            }
        ),
        Err(RuleError::WrongPhase)
    );
    assert_eq!(
        apply(&mut g, P0, Action::ChooseNoble { noble: 0 }),
        Err(RuleError::WrongPhase)
    );
}

#[test]
fn legal_actions_at_start() {
    let g = game(4);
    let acts = legal_actions(&g, P0);
    // C(5,3)=10 triples + 5 two-same + 12 visible reserves + 3 deck reserves; nothing affordable, no pass
    assert_eq!(
        acts.iter()
            .filter(|a| matches!(a, Action::TakeThreeDifferent { .. }))
            .count(),
        10
    );
    assert_eq!(
        acts.iter()
            .filter(|a| matches!(a, Action::TakeTwoSame { .. }))
            .count(),
        5
    );
    assert_eq!(
        acts.iter()
            .filter(|a| matches!(a, Action::ReserveVisible { .. }))
            .count(),
        12
    );
    assert_eq!(
        acts.iter()
            .filter(|a| matches!(a, Action::ReserveDeck { .. }))
            .count(),
        3
    );
    assert!(!acts.contains(&Action::Pass));
    assert!(legal_actions(&g, P1).is_empty(), "not their turn");
    for a in &acts {
        assert!(validate(&g, P0, a).is_ok());
    }
}

#[test]
fn pass_only_when_nothing_else_possible() {
    let mut g = game(2);
    assert_eq!(
        apply(&mut g, P0, Action::Pass),
        Err(RuleError::PassNotAllowed)
    );
    // Stalemate: empty bank, reserve full, nothing affordable
    g.bank = Tokens::default();
    g.players[0].reserved = (0..3)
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
    g.board = Default::default();
    g.decks = Default::default();
    assert_eq!(legal_actions(&g, P0), vec![Action::Pass]);
    let ev = apply(&mut g, P0, Action::Pass).unwrap();
    assert!(ev.iter().any(|e| matches!(e, Event::Passed { .. })));
    assert_eq!(g.current, P1);
}
