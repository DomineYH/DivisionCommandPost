//! A battle made again from its record, at any minute, against the one that was played.

use rules_core::battle::Battle;
use rules_core::data::SHIPPED;
use rules_core::types::SIDES;
use rules_replay::{battle, parse};
use serde_json::{Value, json};

const ORDERS: &str = include_str!("../fixtures/replay-orders-core-4.json");
const SERVED: &str = include_str!("../fixtures/replay-served-core-4.json");
const HOENG: &str = include_str!("../fixtures/replay-hoeng-core-4.json");

/// The record as it was after `minute` minutes.
fn until(json: &str, minute: i32) -> Value {
    let mut v: Value = serde_json::from_str(json).unwrap();
    v["inputs"].as_array_mut().unwrap().retain(|x| x["at"].as_i64().unwrap() <= minute as i64);
    v
}

/// Played as a server does, from one save to the next.
#[test]
fn a_battle_made_again_is_the_one_that_was_played() {
    for (json, minutes) in [(ORDERS, vec![0, 47, 111, 180]), (SERVED, vec![2, 150]), (HOENG, vec![0, 1163])] {
        let r = parse(SHIPPED, json).unwrap();
        let mut played = Battle::new(SHIPPED, &r.setup).unwrap();
        let mut compared = 0;
        for minute in 0..=r.duration {
            for x in r.inputs.iter().filter(|x| x.at == minute) {
                played.feed(&x.input).unwrap();
            }
            if minutes.contains(&minute) {
                compared += 1;
                let mut again = battle(SHIPPED, &until(json, minute), minute).unwrap();
                assert_eq!(again.hash(), played.hash(), "{minute}");
                // What happened before was told then.
                assert!(again.take_events().is_empty() && again.take_ai_orders().is_empty(), "{minute}");
                assert!(SIDES.into_iter().all(|side| again.take_side(side).events.is_empty()), "{minute}");
            }
            if minute % 60 == 0 {
                played = Battle::restore(SHIPPED, r.setup.map, &played.save()).unwrap();
            }
            if minute < r.duration {
                played.step();
            }
        }
        assert_eq!((played.hash(), compared), (r.end_hash, minutes.len()));
    }
}

#[test]
fn a_record_that_is_no_battle_of_this_build_gives_none() {
    let with = |key: &str, x: Value| {
        let mut v = until(SERVED, 2);
        v[key] = x;
        battle(SHIPPED, &v, 2)
    };
    assert!(battle(SHIPPED, &until(SERVED, 2), 2).is_some());
    assert!(with("ruleVersion", json!("core-3")).is_none());
    assert!(with("ruleVersion", Value::Null).is_none());
    assert!(with("dataVersion", json!("x")).is_none());
    // An input of a minute that has not come, and a minute that never comes.
    assert!(battle(SHIPPED, &until(SERVED, 150), 2).is_none());
    assert!(battle(SHIPPED, &until(HOENG, 1163), 1164).is_none());
    assert!(battle(SHIPPED, &until(SERVED, 0), -1).is_none());
}
