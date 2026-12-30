//! Replay files: what they become for the core, and which are refused. Cases from `src/api/replay.test.ts`.

use rules_core::data::SHIPPED;
use rules_core::probe::Matchup;
use rules_core::replay::{Command, Input, replay_end_hash};
use rules_core::state::Commander;
use rules_core::types::{MapId, NationId, Side};
use rules_replay::{ParseError, Replay, parse};
use serde_json::{Value, json};

const DABU: &str = include_str!("../fixtures/replay-dabu-core-4.json");
const BAEK: &str = include_str!("../fixtures/replay-baek-core-4.json");

/// The shorter fixed replay with one change.
fn with(change: impl FnOnce(&mut Value)) -> Result<Replay, ParseError> {
    let mut v: Value = serde_json::from_str(DABU).unwrap();
    change(&mut v);
    parse(SHIPPED, &v.to_string())
}

fn inputs(rows: Value) -> Result<Vec<(i32, Input)>, ParseError> {
    let replay = with(|v| v["inputs"] = rows)?;
    Ok(replay.inputs.into_iter().map(|x| (x.at, x.input)).collect())
}

#[test]
fn the_fixed_replays_end_in_the_hash_they_record() {
    for (json, minutes) in [(DABU, 90), (BAEK, 2160)] {
        let r = parse(SHIPPED, json).unwrap();
        assert_eq!(r.duration, minutes);
        assert_eq!(replay_end_hash(SHIPPED, &r.setup, &r.inputs, r.duration), Ok(r.end_hash));
    }
}

/// A battle that a player gave up, or that the server ended earlier than the rules do, cannot be told from its state.
#[test]
fn the_recorded_reason_of_the_end_is_kept() {
    for reason in ["time", "annihilation", "resign", "forfeit", "void"] {
        assert_eq!(with(|v| v["end"]["reason"] = json!(reason)).unwrap().end_reason, reason);
    }
    let other = with(|v| v["end"]["reason"] = json!("moon")).unwrap_err();
    assert_eq!(other, ParseError::Unknown("reason", "moon".into()));
    assert_eq!(with(|v| _ = v.as_object_mut().unwrap().remove("end")).unwrap_err(), ParseError::Field("end"));
}

/// The built-in AI bought and deployed the units in the file from the shipped data.
#[test]
fn the_setup_is_the_one_the_core_makes_itself() {
    let r = parse(SHIPPED, BAEK).unwrap();
    let nations = [NationId::Rok, NationId::Pva];
    let mut want = Matchup { map: MapId::Baek, nations, seed: 12345, commanders: [Commander::Builtin; 2] }.auto(SHIPPED, 100);
    let mut count = [0; 2];
    for u in &mut want.units {
        count[u.side as usize] += 1;
        let side = if u.side == Side::Attacker { "attacker" } else { "defender" };
        u.id = format!("{side}-{}", count[u.side as usize]);
    }
    assert_eq!(r.setup, want);
}

#[test]
fn every_kind_of_input_is_read() {
    let (side, unit) = (Side::Defender, "defender-2");
    let hex = json!({"q": 26, "r": 5});
    let order = |order: i32, command: Value| {
        let toward = json!({"q": 43, "r": 0});
        json!({
            "at": 1, "order": order, "kind": "order", "side": "defender", "unitId": unit, "command": command, "toward": toward,
        })
    };
    let read = inputs(json!([
        order(0, json!({"type": "move", "to": hex})),
        order(1, json!({"type": "attack", "target": "attacker-2"})),
        order(2, json!({"type": "fire", "at": hex})),
        order(3, json!({"type": "patrol", "to": hex})),
        order(4, json!({"type": "stop"})),
        {"at": 2, "order": 0, "kind": "aim", "unitId": unit, "toward": hex},
        {"at": 2, "order": 1, "kind": "aim", "unitId": unit, "toward": null},
        {"at": 2, "order": 2, "kind": "commander", "side": "defender", "mode": "external"},
        {"at": 2, "order": 3, "kind": "manual", "unitIds": [unit], "manual": true},
    ]));
    let to = 5 * 44 + 26;
    let order = |cmd| (1, Input::Order { side, unit: unit.into(), cmd });
    let aim = |toward| (2, Input::Aim { unit: unit.into(), toward });
    let want = vec![
        order(Command::Move { to }),
        order(Command::Attack { target: "attacker-2".into(), toward: 43 }),
        order(Command::Fire { to }),
        order(Command::Patrol { to }),
        order(Command::Stop),
        aim(Some(to)),
        aim(None),
        (2, Input::Commander { side, mode: Commander::External }),
        (2, Input::Manual { unit: unit.into(), on: true }),
    ];
    assert_eq!(read, Ok(want));
}

/// `(at, order)` decides, not the place in the file; the units of one input keep the order in which it names them, and
/// inputs of the same order keep their places.
#[test]
fn inputs_are_sorted_and_their_units_taken_one_by_one() {
    let manual = |at: i32, order: i32, units: &[&str], on: bool| {
        json!({"at": at, "order": order, "kind": "manual", "unitIds": units, "manual": on})
    };
    let read = inputs(json!([
        manual(5, 10, &["attacker-3"], true),
        manual(5, 2, &["attacker-5", "attacker-2"], false),
        manual(4, 3, &["attacker-2"], true),
        manual(5, 2, &["attacker-4"], true),
        manual(0, 7, &[], true),
    ]));
    let want = [(4, 2, true), (5, 5, false), (5, 2, false), (5, 4, true), (5, 3, true)];
    let want = want.map(|(at, n, on)| (at, Input::Manual { unit: format!("attacker-{n}"), on }));
    assert_eq!(read, Ok(want.into()));
}

/// Both orders of two opposite inputs of one minute play, and they end differently.
#[test]
fn the_order_of_one_minute_reaches_the_battle() {
    let end = |first: i32, second: i32| {
        let units = ["attacker-5"];
        let gun = |order: i32, on: bool| json!({"at": 3, "order": order, "kind": "manual", "unitIds": units, "manual": on});
        let r = with(|v| v["inputs"] = json!([gun(first, true), gun(second, false)])).unwrap();
        replay_end_hash(SHIPPED, &r.setup, &r.inputs, r.duration).unwrap()
    };
    assert_ne!(end(0, 1), end(1, 0));
}

#[test]
fn other_versions_are_refused() {
    let refused = |key: &str, version: &str| with(|v| v[key] = json!(version)).unwrap_err();
    assert_eq!(refused("ruleVersion", "core-1"), ParseError::RuleVersion("core-1".into()));
    assert_eq!(refused("ruleVersion", "demo-engine-1"), ParseError::RuleVersion("demo-engine-1".into()));
    assert_eq!(refused("dataVersion", "demo-data-1"), ParseError::DataVersion("demo-data-1".into()));
    // The demo data, before and after it got a doctrine, and the shipped data before a scenario had its hour of start and
    // before a nation had its balance values.
    for old in [
        "50eb11329e60024729682526b5acbf32fbd4bdce1d59f0e3a996534274301df7",
        "5ec8768d517b17b74735848101f2dd953ec9a98b0d982460a613c76ab1e4262e",
        "e5daf794b06aaa14a2a15b39372efa11543448465b9d14e29f3355157e731a9c",
        "7f6067dcb4e02aae8292f79db715f0dd1cb97d5ed8d270f223a54dcd84fa4048",
    ] {
        assert_eq!(refused("dataVersion", old), ParseError::DataVersion(old.into()));
    }
}

#[test]
fn names_the_core_does_not_have_are_refused() {
    let unknown = |pointer: &str, key: &'static str| {
        let e = with(|v| *v.pointer_mut(pointer).unwrap() = json!("moon")).unwrap_err();
        assert_eq!(e, ParseError::Unknown(key, "moon".into()), "{pointer}");
    };
    unknown("/mapId", "mapId");
    unknown("/sides/attacker/faction", "faction");
    unknown("/sides/defender/loadout/0/typeId", "typeId");
    unknown("/commanders/attacker", "attacker");
    unknown("/inputs/0/kind", "kind");
    unknown("/inputs/0/side", "side");
    unknown("/inputs/0/command/type", "type");
    // An item of the other nation.
    let e = with(|v| v["sides"]["attacker"]["loadout"][0]["typeId"] = json!("kpa-reg")).unwrap_err();
    assert_eq!(e, ParseError::Unknown("typeId", "kpa-reg".into()));
}

#[test]
fn numbers_must_be_integers_in_range() {
    for (pointer, key) in [
        ("/seed", "seed"),
        ("/duration", "duration"),
        ("/inputs/0/at", "at"),
        ("/inputs/0/order", "order"),
        ("/inputs/0/command/to/q", "q"),
        ("/sides/attacker/loadout/0/count", "count"),
        ("/sides/defender/deployment/1/hex/r", "r"),
    ] {
        for bad in [json!(3.5), json!("3"), json!(null), json!(1e30)] {
            let e = with(|v| *v.pointer_mut(pointer).unwrap() = bad.clone()).unwrap_err();
            assert_eq!(e, ParseError::Field(key), "{pointer}: {bad}");
        }
    }
    // Minutes do not wrap around.
    assert_eq!(with(|v| v["duration"] = json!((1i64 << 32) + 90)).unwrap_err(), ParseError::Field("duration"));
    assert_eq!(with(|v| _ = v.as_object_mut().unwrap().remove("endHash")).unwrap_err(), ParseError::Field("endHash"));
    assert!(matches!(parse(SHIPPED, "{"), Err(ParseError::Json(_))));
}

/// The low 32 bits are the seed.
#[test]
fn seeds_are_cut_to_32_bits() {
    let seed = |x: i64| with(|v| v["seed"] = json!(x)).unwrap().setup.seed;
    assert_eq!([seed(3), seed(-1), seed((1 << 32) + 3)], [3, u32::MAX, 3]);
}

/// The map is 44 hexes wide and 30 high. Column 44 of a row would be the first hex of the next one.
#[test]
fn hexes_off_the_map_are_refused() {
    for (q, r) in [(44, 0), (-1, 5), (0, 30), (0, -1), (1 << 40, 0)] {
        let hex = json!({"q": q, "r": r});
        for pointer in ["/inputs/0/command/to", "/sides/attacker/deployment/2/hex"] {
            let e = with(|v| *v.pointer_mut(pointer).unwrap() = hex.clone()).unwrap_err();
            assert_eq!(e, ParseError::OffMap { q, r }, "{pointer}");
        }
        let aim = json!([{"at": 0, "order": 0, "kind": "aim", "unitId": "attacker-2", "toward": hex}]);
        assert_eq!(inputs(aim), Err(ParseError::OffMap { q, r }));
    }
}

#[test]
fn loadouts_stay_within_the_table_of_organization() {
    let buy = |lines: &[(&str, i64)]| {
        with(|v| {
            let line = |(id, count): &(&str, i64)| json!({"typeId": id, "count": count});
            let loadout: Vec<Value> = lines.iter().map(line).collect();
            v["sides"]["attacker"] = json!({"faction": "rok", "loadout": loadout, "deployment": []});
        })
    };
    let max = SHIPPED.nations[0].items.iter().find(|it| it.id == "reg").unwrap().max as i64;
    let reg = ParseError::Loadout("rok-reg".into());
    let units = |r: Replay| r.setup.units.iter().filter(|u| u.side == Side::Attacker).count() as i64;
    assert_eq!(units(buy(&[("rok-reg", max)]).unwrap()), 1 + 3 * max);
    // Lines of one item add up.
    assert_eq!(units(buy(&[("rok-reg", 1), ("rok-reg", max - 1)]).unwrap()), 1 + 3 * max);
    assert_eq!(buy(&[("rok-reg", 1), ("rok-reg", max)]).unwrap_err(), reg);
    for count in [max + 1, 256, 257, -1, i64::MAX] {
        assert_eq!(buy(&[("rok-reg", count)]).unwrap_err(), reg, "{count}");
    }
    // Every nation has a name for every regiment it may field.
    assert!(SHIPPED.nations.iter().all(|n| n.items.iter().all(|it| it.id != "reg" || it.max as usize <= n.regs.len())));
}

#[test]
fn deployments_must_match_the_loadout() {
    let refused = |change: &dyn Fn(&mut Vec<Value>)| {
        with(|v| change(v["sides"]["defender"]["deployment"].as_array_mut().unwrap())).unwrap_err()
    };
    let e = refused(&|d| d[1]["typeId"] = json!("kpa-t34"));
    assert_eq!(e, ParseError::Deployment("defender-2".into()));
    let e = refused(&|d| d[1]["unitId"] = json!("defender-99"));
    assert_eq!(e, ParseError::Deployment("defender-99".into()));
    let e = refused(&|d| d.push(d[1].clone()));
    assert_eq!(e, ParseError::Deployment("defender-2".into()));
    // A unit that is left out found no room.
    let r = with(|v| _ = v["sides"]["defender"]["deployment"].as_array_mut().unwrap().remove(1)).unwrap();
    let absent: Vec<&str> = r.setup.units.iter().filter(|u| u.idx.is_none()).map(|u| u.id.as_str()).collect();
    assert_eq!(absent, ["defender-2"]);
}
