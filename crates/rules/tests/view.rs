use casper_rules::*;

#[test]
fn public_view_never_leaks_seed_or_deck_order() {
    let g = new_game(3, 0xDEAD_BEEF_1234).unwrap();
    for viewer in [None, Some(PlayerId(0)), Some(PlayerId(2))] {
        let json = serde_json::to_value(public_view(&g, viewer)).unwrap();
        let text = json.to_string();
        assert!(json["config"].get("seed").is_none(), "seed leaked: {text}");
        assert!(!text.contains("seed"), "seed key anywhere: {text}");
        assert!(json.get("decks").is_none());
        assert_eq!(json["config"]["player_count"], 3);
        assert_eq!(json["config"]["target_score"], 15);
        // deck contents are never exposed, only counts
        let top = g.decks[0].last().unwrap();
        let in_board = g.board.iter().flatten().any(|c| c.id == top.id);
        assert!(!in_board);
        assert_eq!(json["deck_counts"][0], g.decks[0].len());
    }
}

#[test]
fn public_config_roundtrips() {
    let g = new_game(2, 5).unwrap();
    let v = public_view(&g, None);
    assert_eq!(
        v.config,
        PublicConfig {
            player_count: 2,
            target_score: 15
        }
    );
    let back: PublicGameState = serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();
    assert_eq!(back, v);
}
