use casper_rules::*;
use std::collections::HashSet;

#[test]
fn card_counts_by_tier() {
    let cards = all_cards();
    assert_eq!(cards.len(), 90);
    for (tier, n) in [(1u8, 40usize), (2, 30), (3, 20)] {
        assert_eq!(
            cards.iter().filter(|c| c.tier == tier).count(),
            n,
            "tier {tier}"
        );
    }
}

#[test]
fn card_ids_are_unique_and_dense() {
    let cards = all_cards();
    for (i, c) in cards.iter().enumerate() {
        assert_eq!(c.id as usize, i);
    }
}

#[test]
fn cards_balanced_per_color_and_tier() {
    let cards = all_cards();
    for (tier, n) in [(1u8, 8usize), (2, 6), (3, 4)] {
        for color in Color::ALL {
            let k = cards
                .iter()
                .filter(|c| c.tier == tier && c.bonus == color)
                .count();
            assert_eq!(k, n, "tier {tier} {color:?}");
        }
    }
}

#[test]
fn card_totals_match_official_deck() {
    let cards = all_cards();
    let points = |t: u8| {
        cards
            .iter()
            .filter(|c| c.tier == t)
            .map(|c| c.points as u32)
            .sum::<u32>()
    };
    assert_eq!((points(1), points(2), points(3)), (5, 55, 80));
    // Total cost per color per tier is symmetric across the five colors.
    for (tier, total) in [(1u8, 33u32), (2, 41), (3, 43)] {
        for ci in 0..5 {
            let s: u32 = cards
                .iter()
                .filter(|c| c.tier == tier)
                .map(|c| c.cost[ci] as u32)
                .sum();
            assert_eq!(s, total, "tier {tier} color {ci}");
        }
    }
    // Spot checks of well-known cards.
    // Tier 3, white, 5 points: 3 white + 7 black.
    assert!(cards.iter().any(|c| c.tier == 3
        && c.bonus == Color::White
        && c.points == 5
        && c.cost == [3, 0, 0, 0, 7]));
    // Tier 1 free-of-points green card costing 1 white 1 blue 1 red 1 black.
    assert!(cards.iter().any(|c| c.tier == 1
        && c.bonus == Color::Green
        && c.points == 0
        && c.cost == [1, 1, 0, 1, 1]));
    assert!(cards.iter().all(|c| c.cost.iter().any(|&x| x > 0)));
}

#[test]
fn ten_nobles_worth_three() {
    let nobles = all_nobles();
    assert_eq!(nobles.len(), 10);
    assert!(nobles.iter().all(|n| n.points == 3));
    let reqs: HashSet<[u8; 5]> = nobles.iter().map(|n| n.requirement).collect();
    assert_eq!(reqs.len(), 10, "all distinct");
    let fours = nobles
        .iter()
        .filter(|n| n.requirement.iter().filter(|&&x| x == 4).count() == 2)
        .count();
    let threes = nobles
        .iter()
        .filter(|n| n.requirement.iter().filter(|&&x| x == 3).count() == 3)
        .count();
    assert_eq!((fours, threes), (5, 5));
    let names: HashSet<_> = nobles.iter().map(|n| n.name.clone()).collect();
    assert_eq!(names.len(), 10);
}

#[test]
fn token_supply_by_player_count() {
    for (players, per_color) in [(2u8, 4u8), (3, 5), (4, 7)] {
        let g = new_game(players, 1).unwrap();
        for c in Color::ALL {
            assert_eq!(g.bank.color(c), per_color, "{players} players");
        }
        assert_eq!(g.bank.gold, 5);
    }
}

#[test]
fn nobles_are_players_plus_one() {
    for p in 2..=4u8 {
        let g = new_game(p, 7).unwrap();
        assert_eq!(g.nobles.len(), p as usize + 1);
    }
}

#[test]
fn board_has_four_per_tier_and_decks_hold_rest() {
    let g = new_game(3, 42).unwrap();
    for (i, n) in [40usize, 30, 20].into_iter().enumerate() {
        assert_eq!(g.board[i].len(), 4);
        assert_eq!(g.decks[i].len(), n - 4);
        assert!(g.board[i]
            .iter()
            .chain(g.decks[i].iter())
            .all(|c| c.tier as usize == i + 1));
    }
}

#[test]
fn invalid_player_counts_rejected() {
    assert_eq!(new_game(1, 0).unwrap_err(), RuleError::InvalidPlayerCount);
    assert_eq!(new_game(5, 0).unwrap_err(), RuleError::InvalidPlayerCount);
}

#[test]
fn deterministic_per_seed_and_differs_between_seeds() {
    assert_eq!(new_game(4, 99).unwrap(), new_game(4, 99).unwrap());
    assert_ne!(new_game(4, 99).unwrap(), new_game(4, 100).unwrap());
}

#[test]
fn initial_turn_state() {
    let g = new_game(2, 5).unwrap();
    assert_eq!(g.current, PlayerId(0));
    assert_eq!(g.phase, Phase::Main);
    assert_eq!(g.players.len(), 2);
    assert!(g
        .players
        .iter()
        .all(|p| p.tokens.total() == 0 && p.purchased.is_empty()));
    assert!(!g.final_round);
    assert_eq!(g.config.target_score, 15);
}

#[test]
fn state_roundtrips_through_json() {
    let g = new_game(3, 8).unwrap();
    let s = serde_json::to_string(&g).unwrap();
    let back: GameState = serde_json::from_str(&s).unwrap();
    assert_eq!(g, back);
}

#[test]
fn action_json_shape() {
    let a = Action::TakeTwoSame { color: Color::Red };
    assert_eq!(
        serde_json::to_string(&a).unwrap(),
        r#"{"type":"take_two_same","color":"red"}"#
    );
    let back: Action = serde_json::from_str(r#"{"type":"reserve_deck","tier":2}"#).unwrap();
    assert_eq!(back, Action::ReserveDeck { tier: 2 });
}
