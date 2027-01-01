//! Playing a record: any minute looks as if one had walked to it, and what cannot be played is refused when it is opened.

mod kit;

use kit::*;
use rules_core::battle::Battle;
use rules_core::data::SHIPPED;
use rules_core::types::SIDES;
use rules_json::replay::Replay;
use serde_json::{Value, json};

const DABU: &str = include_str!("../../replay/fixtures/replay-dabu-core-4.json");
const BAEK: &str = include_str!("../../replay/fixtures/replay-baek-core-4.json");
const ORDERS: &str = include_str!("../../replay/fixtures/replay-orders-core-4.json");
const VIEWS: [&str; 3] = ["attacker", "defender", "all"];

fn with(change: impl FnOnce(&mut Value)) -> Result<Replay, &'static str> {
    let mut r = json(DABU);
    change(&mut r);
    Replay::open(&r.to_string())
}

/// The core walks the record without saved states; every frame shows what it holds in that minute.
#[test]
fn frames_show_the_battle_as_walked_from_the_start() {
    let record = json(DABU);
    let parsed = rules_replay::parse(SHIPPED, DABU).unwrap();
    let mut core = Battle::new(SHIPPED, &parsed.setup).unwrap();
    let mut player = Replay::open(DABU).unwrap();
    assert_eq!(player.duration(), 90);
    let hex = |i: u16| at(i as i32 % COLS, i as i32 / COLS);
    for minute in 0..=90 {
        for x in parsed.inputs.iter().filter(|x| x.at == minute) {
            core.feed(&x.input).unwrap();
        }
        for (name, side) in VIEWS.into_iter().zip(SIDES) {
            let (frame, v) = (json(&player.frame(minute, name).unwrap()), core.view(side));
            assert_integers(&frame, name);
            assert_eq!(frame["at"], json!(minute));
            assert_eq!(frame["visibleHexes"], json!(v.visible), "{name} {minute}");
            let units = frame["units"].as_array().unwrap();
            assert!(units.iter().all(|u| u["side"] == name));
            let shown: Vec<_> = units.iter().map(|u| (u["id"].clone(), u["hex"].clone(), u["strength"].clone())).collect();
            let want: Vec<_> = v.units.iter().map(|u| (json!(u.id), json!(u.hex.map(hex)), json!(u.men))).collect();
            assert_eq!(shown, want, "{name} {minute}");
            let contacts: Vec<_> = v.contacts.iter().map(|c| hex(c.idx)).collect();
            let shown: Vec<_> = frame["contacts"].as_array().unwrap().iter().map(|c| c["hex"].clone()).collect();
            assert_eq!(shown, contacts, "{name} {minute}");
            // The side's own score counts only the losses that it saw.
            assert_eq!(frame["score"][name]["enemyLosses"], json!(v.score[0].enemy_losses));
        }
        let all = json(&player.frame(minute, "all").unwrap());
        assert_integers(&all, "all");
        assert_eq!(all["units"].as_array().unwrap().len(), core.state().units.len());
        assert_eq!(all["score"]["attacker"]["enemyLosses"], json!(core.tally()[0].enemy_losses));
        assert!(all.get("contacts").is_none() && all.get("visibleHexes").is_none());
        assert_eq!(all["ended"], if minute == 90 { json!("resign") } else { Value::Null });
        core.step();
    }
    assert_eq!(player.hash().unwrap(), record["endHash"].as_str().unwrap());
}

/// The same of a battle with every kind of input, what it records of them included.
#[test]
fn every_number_of_a_battle_with_orders_is_an_integer() {
    let record = json(ORDERS);
    let (mut player, mut b) = (Replay::open(ORDERS).unwrap(), live(&record));
    for minute in 0..=player.duration() {
        for view in VIEWS {
            assert_integers(&json(&player.frame(minute, view).unwrap()), view);
        }
        for x in record["inputs"].as_array().unwrap().iter().filter(|x| x["at"] == minute) {
            let id = |x: &Value| x.as_str().unwrap().to_string();
            match x["kind"].as_str().unwrap() {
                "order" => {
                    let mut order = x["command"].clone();
                    order["toward"] = x["toward"].clone();
                    b.apply(&id(&x["side"]), &id(&x["unitId"]), &order.to_string()).unwrap();
                    if order["type"] == "attack" {
                        // Aimed anew when the contact has moved, or at nothing when it is gone.
                        b.refresh(&id(&x["side"]), &links(&[(&id(&x["unitId"]), "c1")])).unwrap();
                    }
                }
                "manual" => b.set_manual(&id(&x["unitIds"][0]), x["manual"] == true).unwrap(),
                "commander" => b.set_commander(&id(&x["side"]), &id(&x["mode"])).unwrap(),
                _ => {}
            }
        }
        b.step();
    }
    let inputs = json(&b.inputs());
    assert_integers(&inputs, "inputs");
    let kinds: std::collections::BTreeSet<_> = inputs.as_array().unwrap().iter().map(|x| x["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["aim", "commander", "manual", "order"].into());
}

/// Around a saved state, at the end and back: the same frame whatever was asked before.
#[test]
fn a_frame_does_not_depend_on_the_one_before() {
    let minutes = [0, 59, 60, 61, 2160];
    let frames = |r: &mut Replay, minute| VIEWS.map(|view| r.frame(minute, view).unwrap());
    // One player that only goes forward, minute by minute around the frames.
    let mut walker = Replay::open(BAEK).unwrap();
    let mut walked = Vec::new();
    for minute in 0..=2160 {
        walker.frame(minute, "all").unwrap();
        if minutes.contains(&minute) {
            walked.push(frames(&mut walker, minute));
        }
    }
    // One that walks to the end at once, and one that has walked only a part when it goes back.
    for order in [[4, 1, 3, 0, 2, 3, 2, 1, 4, 0], [1, 0, 3, 1, 2, 0, 3, 4, 2, 1]] {
        let mut player = Replay::open(BAEK).unwrap();
        for i in order {
            assert!(frames(&mut player, minutes[i]) == walked[i], "minute {}", minutes[i]);
        }
        assert_eq!(player.hash().unwrap(), json(BAEK)["endHash"].as_str().unwrap());
        // Asking for the end moves no frame.
        assert!(frames(&mut player, 61) == walked[3]);
    }
    let mut player = walker;
    // Outside the battle there is only its first and its last minute.
    assert!(frames(&mut player, -5) == walked[0] && frames(&mut player, 9999) == walked[4]);
    assert_eq!(player.frame(0, "north"), Err("view"));
}

/// Inputs of minute 60 are part of the saved state of that minute and are not taken twice.
#[test]
fn inputs_are_taken_once_also_in_the_minute_of_a_saved_state() {
    let order = |at: i32, order: i32, q: i32| {
        let command = json!({ "type": "move", "to": { "q": q, "r": 5 } });
        json!({ "at": at, "order": order, "kind": "order", "side": "attacker", "unitId": "attacker-2", "command": command })
    };
    let mut r = with(|r| r["inputs"] = json!([order(60, 1, 30), order(60, 0, 20), order(0, 0, 26), order(90, 0, 24)])).unwrap();
    let to = |r: &mut Replay, minute| unit(&json(&r.frame(minute, "attacker").unwrap()), "attacker-2")["order"]["to"]["q"].clone();
    for (minute, q) in [(60, 30), (90, 24), (0, 26), (61, 30), (60, 30)] {
        assert_eq!(to(&mut r, minute), json!(q), "minute {minute}");
    }
}

#[test]
fn records_that_cannot_be_played_are_refused_when_opened() {
    let refused = |change: &dyn Fn(&mut Value)| with(change).err();
    for version in ["demo-engine-1", "core-1", "core-2", "core-3", "fake-script-1"] {
        assert_eq!(refused(&|r| r["ruleVersion"] = json!(version)), Some("version"), "{version}");
    }
    assert_eq!(refused(&|r| r["dataVersion"] = json!("demo-data-1")), Some("version"));
    assert_eq!(refused(&|r| r["mapId"] = json!("moon")), Some("map"));
    assert_eq!(refused(&|r| r["sides"]["attacker"]["loadout"][0]["typeId"] = json!("kpa-reg")), Some("loadout"));
    assert_eq!(refused(&|r| r["sides"]["attacker"]["deployment"][0]["unitId"] = json!("attacker-9")), Some("deployment"));
    assert_eq!(refused(&|r| r["end"]["reason"] = json!("moon")), Some("field"));
    for duration in [-1, 2161] {
        assert_eq!(refused(&|r| r["duration"] = json!(duration)), Some("duration"), "{duration}");
    }
    for at in [-1, 91] {
        assert_eq!(refused(&|r| r["inputs"][0]["at"] = json!(at)), Some("inputs"), "{at}");
    }
    assert_eq!(Replay::open("{").err(), Some("field"));

    // The attacker has no unit that can hold ground: the rules end the battle in its first minute.
    let (setup, _) = setup([&[("m3", 24, 3)], &[("reg", 24, 10)]], MANUAL, 1);
    let mut b = live(&setup);
    b.step();
    let mut r = record(&setup, &b, "annihilation");
    assert_eq!(Replay::open(&r.to_string()).unwrap().hash(), Ok(b.hash()));
    // Whether it ends too early shows only when it is walked that far. What comes before still plays.
    r["duration"] = json!(2);
    let mut early = Replay::open(&r.to_string()).unwrap();
    for _ in 0..2 {
        assert!(early.frame(1, "all").is_ok());
        assert_eq!(early.frame(2, "all"), Err("ended"));
        assert_eq!(early.hash(), Err("ended"));
    }
}
