//! The battle that a server runs: what it shows each side between two refreshes, and which orders it takes.

mod kit;

use kit::*;
use rules_core::battle::Battle;
use rules_core::data::SHIPPED;
use rules_json::live::Live;
use rules_json::replay::Replay;
use serde_json::json;

const SIDES: [&str; 2] = ["attacker", "defender"];
/// A battalion each out of reach, so that the battle goes on.
const FAR: Put = ("reg", 40, 28);

/// Two battalions and a battery against a tank that drives off in minute `start`. It is out of sight 14 minutes later.
fn chase(start: i32, minutes: i32, mut each: impl FnMut(&mut Live)) -> (Live, [Vec<String>; 2]) {
    let attackers = [("reg", 24, 8), ("reg", 23, 8), ("m3", 24, 3)];
    let (setup, ids) = setup([&attackers, &[("t34", 24, 10), FAR]], MANUAL, 11);
    let mut b = live(&setup);
    each(&mut b);
    while b.minute() < minutes {
        if b.minute() == start {
            order(&mut b, "defender", &ids[1][0], json!({ "type": "move", "to": at(38, 10) }));
        }
        b.step();
        each(&mut b);
    }
    (b, ids)
}

/// A server that refreshes both sides every so many minutes: every one if it has no delay.
fn every(minutes: i32) -> impl FnMut(&mut Live) {
    move |b| {
        if b.minute() % minutes == 0 {
            for side in SIDES {
                assert_eq!(b.refresh(side, "[]"), Ok(String::new()));
            }
        }
    }
}

#[test]
fn a_refresh_every_minute_shows_the_ledger_of_the_minute() {
    let attackers = [("reg", 24, 8), ("reg", 23, 8), ("reg", 25, 8), ("m3", 24, 3), ("rec", 12, 6)];
    let defenders = [("reg", 24, 10), ("reg", 25, 11), ("rec", 12, 9), ("t34", 30, 14)];
    let (setup, _) = setup([&attackers, &defenders], ["builtin"; 2], 50);
    let mut b = live(&setup);
    let mut core = Battle::new(SHIPPED, &rules_replay::setup(SHIPPED, &setup).unwrap()).unwrap();
    let (mut contacts, mut ghosts) = (0, 0);
    for _ in 0..240 {
        for (side, k) in SIDES.into_iter().zip(rules_core::types::SIDES) {
            b.refresh(side, "[]").unwrap();
            let (v, now) = (view(&b, side), core.view(k));
            let shown: Vec<_> = v["contacts"].as_array().unwrap().iter().map(|c| (c["contactId"].clone(), c["hex"].clone())).collect();
            let hex = |i: u16| at(i as i32 % COLS, i as i32 / COLS);
            let want: Vec<_> = now.contacts.iter().map(|c| (json!(format!("c{}", c.no)), hex(c.idx))).collect();
            assert_eq!(shown, want, "{side} minute {}", b.minute());
            let want: Vec<_> = now.ghosts.iter().map(|x| json!({ "hex": hex(x.idx), "lastSeenAt": x.minute })).collect();
            assert_eq!(v["ghosts"], json!(want), "{side} minute {}", b.minute());
            let (mine, enemy) = (&now.score[0], &now.score[1]);
            let score = |x: &rules_core::view::Score| {
                json!({ "objectives": x.objectives, "enemyLosses": x.enemy_losses, "bonus": x.bonus })
            };
            assert_eq!(v["score"], json!({ "mine": score(mine), "enemy": score(enemy) }));
            assert_eq!(v["asOf"], v["gameTime"]);
            (contacts, ghosts) = (contacts + now.contacts.len(), ghosts + now.ghosts.len());
        }
        b.step();
        core.step();
    }
    assert_eq!(b.hash(), core.hash());
    assert!(contacts > 0 && ghosts > 0);
}

/// The PVA attacks in this record. Its six points are in every score that the boundary gives out, live and replayed, and the
/// parts add up to the score that the core decides the battle by.
#[test]
fn the_points_of_an_attacking_nation_are_in_every_score() {
    const HOENG: &str = include_str!("../../replay/fixtures/replay-hoeng-core-4.json");
    let mut b = live(&json(HOENG));
    let mut core = Battle::new(SHIPPED, &rules_replay::parse(SHIPPED, HOENG).unwrap().setup).unwrap();
    let mut replay = Replay::open(HOENG).unwrap();
    for _ in 0..=120 {
        every(1)(&mut b);
        let all = json(&b.all().unwrap())["score"].clone();
        let sum = |x: &serde_json::Value| x.as_object().unwrap().values().map(|n| n.as_i64().unwrap() as i32).sum::<i32>();
        assert_eq!(SIDES.map(|side| sum(&all[side])), core.score(), "minute {}", b.minute());
        assert_eq!(json(&replay.frame(b.minute(), "all").unwrap())["score"], all);
        for (side, foe, mine, enemy) in [("attacker", "defender", 6, 0), ("defender", "attacker", 0, 6)] {
            assert_eq!((&all[side]["bonus"], &all[foe]["bonus"]), (&json!(mine), &json!(enemy)));
            let shown = &view(&b, side)["score"];
            assert_eq!((&shown["mine"]["bonus"], &shown["enemy"]["bonus"]), (&json!(mine), &json!(enemy)));
            let frame = json(&replay.frame(b.minute(), side).unwrap());
            assert_eq!((&frame["score"][side]["bonus"], &frame["score"][foe]["bonus"]), (&json!(mine), &json!(enemy)));
        }
        b.step();
        core.step();
    }
}

/// Refreshed in minutes 0, 10 and 20; the tank is gone from the ledger of the minute in 15.
#[test]
fn an_attack_keeps_the_number_it_was_ordered_with_until_the_next_refresh() {
    let (mut now, _) = chase(1, 15, every(1));
    assert_eq!(view(&now, "attacker")["contacts"], json!([]));
    assert_eq!(now.resolve("attacker", "c1"), Ok(String::new()));

    let (mut b, [a, d]) = chase(1, 13, every(10));
    let seen = json!({ "unitId": d[0], "hex": at(26, 11) });
    attack(&mut b, "attacker", &a[0], "c1");
    b.step();
    b.step();
    assert_eq!(b.minute(), now.minute());
    // Both the first attack and one ordered now go by what the side is shown.
    assert_eq!(json(&b.resolve("attacker", "c1").unwrap()), seen);
    attack(&mut b, "attacker", &a[1], "c1");
    let both = links(&[(&a[1], "c1"), (&a[0], "c1")]);
    let v = json(&b.view("attacker", &both).unwrap());
    assert_eq!((&v["gameTime"], &v["asOf"]), (&json!(15), &json!(10)));
    assert_eq!(v["contacts"][0]["hex"], at(26, 11));
    for id in &a[..2] {
        assert_eq!(unit(&v, id)["order"], json!({ "type": "attack", "target": "c1" }));
    }
    // Without a link there is no number to show.
    let one = json(&b.view("attacker", &links(&[(&a[0], "c1")])).unwrap());
    assert_eq!(unit(&one, &a[1])["order"], json!({ "type": "hold" }));

    while b.minute() < 20 {
        b.step();
    }
    let gone = json(&b.refresh("attacker", &both).unwrap());
    let lost = |id: &String| json!({ "unitId": id, "toward": null });
    assert_eq!(gone, json!({ "cut": [a[1], a[0]], "aimed": [lost(&a[1]), lost(&a[0])] }));
    assert_eq!(b.resolve("attacker", "c1"), Ok(String::new()));
    let v = view(&b, "attacker");
    assert_eq!(v["ghosts"], json!([{ "hex": at(26, 11), "lastSeenAt": 10 }]));
    assert_eq!(unit(&v, &a[0])["order"], json!({ "type": "move", "to": at(26, 11) }));

    // The aims are inputs of the replay, the first refreshes left none.
    let inputs = json(&b.inputs());
    let kinds: Vec<_> = inputs.as_array().unwrap().iter().map(|x| (x["at"].clone(), x["order"].clone(), x["kind"].clone())).collect();
    let row = |at: i32, order: i32, kind: &str| (json!(at), json!(order), json!(kind));
    assert_eq!(kinds, [row(1, 0, "order"), row(13, 0, "order"), row(15, 0, "order"), row(20, 0, "aim"), row(20, 1, "aim")]);
    // Refreshing again changes nothing: the attacks are over, the links stay cut.
    let again = json(&b.refresh("attacker", &both).unwrap());
    assert_eq!(again, json!({ "cut": [a[1], a[0]], "aimed": [] }));
    assert_eq!(json(&b.inputs()), inputs);
    now.step();
}

/// The unit moves in sight of the side: attacks follow it at each refresh, once.
#[test]
fn a_refresh_aims_attacks_at_the_new_hex_of_the_contact() {
    let (mut b, [a, _]) = chase(1, 2, every(1));
    attack(&mut b, "attacker", &a[0], "c1");
    let link = links(&[(&a[0], "c1")]);
    assert_eq!(b.refresh("attacker", &link), Ok(String::new()));
    b.step();
    b.step();
    let moved = json(&b.refresh("attacker", &link).unwrap());
    assert_eq!(moved, json!({ "cut": [], "aimed": [{ "unitId": a[0], "toward": at(24, 11) }] }));
    assert_eq!(b.refresh("attacker", &link), Ok(String::new()));
    let last = json(&b.inputs()).as_array().unwrap().last().unwrap().clone();
    assert_eq!(last, json!({ "at": 4, "order": 0, "kind": "aim", "unitId": a[0], "toward": at(24, 11) }));
}

/// Observed at the refreshes of minutes 10 and 20, lost in minute 24 and missed at 30.
#[test]
fn a_ghost_is_from_the_last_refresh_that_showed_the_contact() {
    let ghosts = |minutes| {
        let mut seen = Vec::new();
        let (b, _) = chase(10, 30, |b| {
            every(minutes)(b);
            if b.minute() % 10 == 0 {
                seen.push(view(b, "attacker")["contacts"].as_array().unwrap().len());
            }
        });
        assert_eq!(seen, [1, 1, 1, 0]);
        view(&b, "attacker")["ghosts"].clone()
    };
    assert_eq!(ghosts(10), json!([{ "hex": at(26, 11), "lastSeenAt": 20 }]));
    assert_eq!(ghosts(1), json!([{ "hex": at(27, 11), "lastSeenAt": 23 }]));
}

/// The losses that the attacker saw pass 800, a point, in minute 358.
#[test]
fn a_point_for_losses_shows_at_the_next_refresh() {
    let attackers = [("reg", 24, 8), ("reg", 23, 8), ("reg", 25, 8), ("m3", 24, 3)];
    let (setup, _) = setup([&attackers, &[("reg", 24, 10), ("reg", 25, 11), ("reg", 30, 14)]], ["builtin"; 2], 25);
    let mut core = Battle::new(SHIPPED, &rules_replay::setup(SHIPPED, &setup).unwrap()).unwrap();
    let mut b = live(&setup);
    let mut points = Vec::new();
    for minute in 1..=360 {
        core.step();
        b.step();
        every(10)(&mut b);
        match minute {
            357 => assert!(core.state().sight[0].seen_loss.floor() < 800),
            358 => assert!(core.state().sight[0].seen_loss.floor() >= 800),
            _ => {}
        }
        points.push(view(&b, "attacker")["score"]["mine"]["enemyLosses"].as_i64().unwrap());
    }
    assert_eq!(points.iter().position(|x| *x == 1), Some(360 - 1));
    assert_eq!(points.iter().max(), Some(&1));
}

/// What a side is told every minute when it is refreshed every `minutes`. Its orders go by what it is shown.
fn told(hidden: Put, minutes: i32) -> (Vec<[String; 3]>, i64, Live) {
    let attackers = [("reg", 24, 8), ("m3", 24, 3), ("rec", 12, 6)];
    let defenders = [("reg", 24, 10), ("reg", 30, 14), ("hq", 20, 20), hidden];
    let (setup, [a, _]) = setup([&attackers, &defenders], MANUAL, 11);
    let mut b = live(&setup);
    let (mut all, mut links, mut contacts) = (Vec::new(), Vec::new(), 0);
    for minute in 0..=120 {
        if minute % minutes == 0 {
            let refreshed = b.refresh("attacker", &json!(links).to_string()).unwrap();
            let cut = maybe(&refreshed)["cut"].as_array().cloned().unwrap_or_default();
            links.retain(|(unit, _): &(String, String)| !cut.iter().any(|x| x == unit));
            all.push([refreshed, String::new(), String::new()]);
        }
        let shown = b.view("attacker", &json!(links).to_string()).unwrap();
        let v = json(&shown);
        contacts += v["contacts"].as_array().unwrap().len() as i64;
        all.push([shown, b.take_events("attacker").unwrap(), json(&b.inputs()).to_string()]);
        match minute {
            3 => order(&mut b, "attacker", &a[1], json!({ "type": "fire", "at": v["contacts"][0]["hex"] })),
            5 => order(&mut b, "attacker", &a[2], json!({ "type": "move", "to": at(18, 9) })),
            8 => {
                let no = v["contacts"][0]["contactId"].as_str().unwrap();
                attack(&mut b, "attacker", &a[0], no);
                links.push((a[0].clone(), no.into()));
            }
            _ => {}
        }
        b.step();
    }
    (all, contacts, b)
}

/// Two battles that differ in one enemy unit, which the attacker never sees: branch, strength, place.
#[test]
fn a_unit_never_seen_changes_nothing_that_the_side_is_told() {
    for minutes in [1, 7] {
        let (a, contacts, battle) = told(("reg", 40, 28), minutes);
        let (b, _, other) = told(("a76", 3, 27), minutes);
        assert_ne!(battle.hash(), other.hash());
        assert_eq!(a.len(), b.len());
        for (x, y) in a.iter().zip(&b) {
            assert_eq!(x, y, "every {minutes}");
        }
        assert!(contacts > 0 && a.iter().any(|x| x[1].contains("engagement")), "every {minutes}");
        let all = json(&battle.all().unwrap());
        assert!(all["losses"]["attacker"]["strengthLost"].as_i64() > Some(0));
    }
}

#[test]
fn an_unidentified_contact_has_three_keys_and_all_numbers_are_integers() {
    let (setup, _) = setup([&[("reg", 24, 8), ("m3", 24, 3), ("rec", 12, 6)], &[("reg", 24, 10), ("t34", 30, 14)]], ["builtin"; 2], 3);
    let mut b = live(&setup);
    let (mut unidentified, mut identified, mut events, mut orders) = (0, 0, 0, 0);
    for _ in 0..=360 {
        let all = json(&b.all().unwrap());
        assert_integers(&all, "all");
        let ai = maybe(&b.take_ai_orders());
        assert_integers(&ai, "ai");
        orders += ai.as_array().map_or(0, Vec::len);
        for side in SIDES {
            b.refresh(side, "[]").unwrap();
            let v = view(&b, side);
            assert_integers(&v, side);
            for c in v["contacts"].as_array().unwrap() {
                let keys: Vec<&String> = c.as_object().unwrap().keys().collect();
                if c["level"] == "unidentified" {
                    assert_eq!(keys, ["contactId", "hex", "level"]);
                    unidentified += 1;
                } else {
                    assert_eq!(keys, ["branch", "contactId", "entrenched", "hex", "level", "moving", "strengthApprox"]);
                    identified += 1;
                }
            }
            let told = maybe(&b.take_events(side).unwrap());
            assert_integers(&told, "events");
            events += told.as_array().map_or(0, Vec::len);
        }
        b.step();
    }
    assert!(unidentified > 0 && identified > 0 && events > 0 && orders > 0);
    assert_integers(&json(&b.inputs()), "inputs");
}

/// Nothing tells a number that is hidden from one that was never given out.
#[test]
fn contacts_that_are_not_shown_resolve_to_the_same_nothing() {
    let (b, _) = chase(1, 20, every(10));
    // c1 was shown and is gone.
    for contact in ["c1", "c2", "c0", "c01", "c+1", "c-1", "1", "c", "", "c99999999999", "defender-2"] {
        assert_eq!(b.resolve("attacker", contact), Ok(String::new()), "{contact}");
    }
    let (b, [_, d]) = chase(1, 8, every(5));
    assert_eq!(json(&b.resolve("attacker", "c1").unwrap())["unitId"], json!(d[0]));
    assert_eq!(b.resolve("attacker", "c01"), Ok(String::new()));
}

#[test]
fn refused_orders_give_their_reason_and_change_nothing() {
    let attackers = [("reg", 24, 8), ("m3", 24, 3), ("rec", 12, 6)];
    let (mut setup, [a, d]) = setup([&attackers, &[("reg", 24, 10), FAR]], MANUAL, 11);
    let mut b = live(&setup);
    let (reg, gun, rec, foe) = (a[0].as_str(), a[1].as_str(), a[2].as_str(), d[0].as_str());
    order(&mut b, "attacker", rec, json!({ "type": "patrol", "to": at(12, 9) }));
    let before = (b.hash(), b.inputs());
    let to = |kind: &str, q: i32, r: i32| json!({ "type": kind, "to": at(q, r) });
    let fire = |q: i32, r: i32| json!({ "type": "fire", "at": at(q, r) });
    let attack = |target: &str| json!({ "type": "attack", "target": target, "toward": at(24, 10) });
    let cases = [
        // The headquarters found no room. Whose unit it is comes first, then whether it is there, then the hex.
        ("attacker-1", json!({ "type": "stop" }), "unit_gone"),
        ("attacker-1", to("move", 99, 2), "unit_gone"),
        ("attacker-99", to("move", 99, 2), "not_your_unit"),
        (foe, json!({ "type": "stop" }), "not_your_unit"),
        (reg, to("move", 99, 2), "bad_hex"),
        (reg, to("move", 3, -1), "bad_hex"),
        (reg, json!({ "type": "move", "to": { "q": 2.5, "r": 3 } }), "bad_hex"),
        (reg, json!({ "type": "attack", "target": foe, "toward": at(44, 0) }), "bad_hex"),
        (reg, attack("defender-99"), "target_not_visible"),
        (reg, attack(gun), "wrong_branch"),
        (gun, attack(foe), "wrong_branch"),
        (reg, fire(24, 10), "wrong_branch"),
        (gun, fire(24, 4), "out_of_range"),
        (gun, fire(0, 29), "out_of_range"),
        (gun, to("patrol", 24, 4), "wrong_branch"),
        (rec, to("patrol", 12, 7), "patrol_out"),
        (reg, to("patrol", 24, 8), "bad_hex"),
        (reg, to("patrol", 24, 20), "out_of_range"),
    ];
    for (unit, order, reason) in &cases {
        assert_eq!(b.check("attacker", unit, &order.to_string()), Ok(*reason), "{unit}: {order}");
        assert_eq!(b.apply("attacker", unit, &order.to_string()), Ok(*reason), "{unit}: {order}");
    }
    // What is no order at all is an error of the caller.
    for order in ["", "{", "7", "{}", r#"{"type":"dance"}"#, r#"{"type":"move"}"#, r#"{"type":"attack","toward":{"q":1,"r":1}}"#] {
        assert!(b.apply("attacker", reg, order).is_err(), "{order}");
    }
    assert_eq!(b.check("north", reg, r#"{"type":"stop"}"#), Err("side"));
    assert_eq!(b.set_commander("attacker", "nobody"), Err("commander"));
    assert_eq!(b.set_manual("attacker-99", true), Err("unit"));
    for bad in ["", "{}", "[1]", r#"[["a"]]"#] {
        assert_eq!(b.refresh("attacker", bad), Err("links"), "{bad}");
        assert_eq!(b.view("attacker", bad), Err("links"), "{bad}");
    }
    assert_eq!((b.hash(), b.inputs()), before);

    setup["mapId"] = "moon".into();
    assert_eq!(Live::new(&setup.to_string()).err(), Some("map"));
    assert_eq!(Live::new("{").err(), Some("json"));
    assert_eq!(Live::new("{}").err(), Some("field"));
}

/// Once the battle has ended a minute does nothing and nobody takes orders.
#[test]
fn an_ended_battle_stands_still() {
    let (setup, [a, _]) = setup([&[("reg", 24, 8)], &[("hq", 20, 20)]], MANUAL, 1);
    let mut b = live(&setup);
    assert_eq!(b.ended(), "");
    b.step();
    assert_eq!(b.ended(), "annihilation");
    let hash = b.hash();
    b.step();
    assert_eq!((b.minute(), b.hash()), (1, hash));
    assert_eq!(b.check("attacker", &a[0], r#"{"type":"stop"}"#), Ok("unit_gone"));
}

/// Every kind of input is recorded in its minute and order, and the record plays to the same end.
#[test]
fn the_record_of_a_battle_plays_to_the_same_end() {
    let attackers = [("reg", 24, 8), ("m3", 24, 3), ("rec", 12, 6)];
    let (setup, [a, _]) = setup([&attackers, &[("reg", 24, 10), FAR]], MANUAL, 11);
    let mut b = live(&setup);
    b.refresh("attacker", "[]").unwrap();
    b.step();
    attack(&mut b, "attacker", &a[0], "c1");
    b.set_manual(&a[1], true).unwrap();
    b.step();
    order(&mut b, "attacker", &a[1], json!({ "type": "fire", "at": at(24, 10) }));
    b.set_commander("defender", "builtin").unwrap();
    (0..40).for_each(|_| b.step());
    let want = json!([
        {
            "at": 1, "order": 0, "kind": "order", "side": "attacker", "unitId": a[0],
            "command": { "type": "attack", "target": "defender-2" }, "toward": at(24, 10),
        },
        { "at": 1, "order": 1, "kind": "manual", "unitIds": [a[1]], "manual": true },
        {
            "at": 2, "order": 0, "kind": "order", "side": "attacker", "unitId": a[1],
            "command": { "type": "fire", "at": at(24, 10) },
        },
        { "at": 2, "order": 1, "kind": "commander", "side": "defender", "mode": "builtin" },
    ]);
    assert_eq!(json(&b.inputs()), want);
    let r = rules_replay::parse(SHIPPED, &record(&setup, &b, "resign").to_string()).unwrap();
    assert_eq!(rules_core::replay::replay_end_hash(SHIPPED, &r.setup, &r.inputs, r.duration), Ok(b.hash()));
}
