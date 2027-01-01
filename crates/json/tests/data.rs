//! Rule data, rosters and deployment. `src/api/core/data.test.ts` compares the values with the notes of the research.

mod kit;

use kit::*;
use rules_core::data::SHIPPED;
use rules_core::deploy;
use rules_core::fx::{Fx, round_div};
use rules_core::hex::{self, prep_map};
use rules_core::state::Hex;
use rules_core::types::{MapId, NationId, Side};
use rules_json::data::*;
use rules_json::names::narrow;
use serde_json::{Value, json};

#[test]
fn every_number_of_the_data_is_an_integer() {
    assert_integers(&json(&data_json().unwrap()), "");
}

/// Decimals leave in hundredths. Data with a third digit needs another scale, here and in `src/api/core/data.ts`.
#[test]
fn hundredths_lose_nothing_of_the_data() {
    for it in SHIPPED.nations.iter().flat_map(|n| n.items) {
        for x in [it.sa, it.ha, it.df] {
            assert_eq!(round_div(hundredths(x).unwrap() as i64 * Fx::ONE.raw(), 100), x.raw(), "{}", it.n);
        }
    }
    // A value that the scale cannot carry does not come back.
    let finer = Fx::from_raw(Fx::ONE.raw() / 8);
    assert_ne!(round_div(hundredths(finer).unwrap() as i64 * Fx::ONE.raw(), 100), finer.raw());
}

/// `i32::MAX` is 21,474,836.47 in hundredths. What is larger is refused instead of wrapping around.
#[test]
fn a_number_that_does_not_fit_is_an_error() {
    assert_eq!(hundredths(Fx::from_int(21_474_836)), Ok(2_147_483_600));
    for x in [Fx::from_int(21_474_837), Fx::from_int(-21_474_837), Fx::from_raw(i64::MAX), Fx::from_raw(i64::MIN)] {
        assert_eq!(hundredths(x), Err("number"), "{x:?}");
    }
    // The losses of a unit go through the same gate.
    assert_eq!(narrow(Fx::from_raw(i64::MAX).round()), Err("number"));
    assert_eq!(narrow(i32::MIN as i64), Ok(i32::MIN));
}

#[test]
fn units_that_are_not_placed_yet_have_no_hex() {
    let own = |deployment: Value| {
        let loadout = json!([{ "typeId": "rok-reg", "count": 1 }, { "typeId": "rok-m3", "count": 1 }]);
        let own = json!({ "faction": "rok", "loadout": loadout, "deployment": deployment }).to_string();
        deploy_units_json("dabu", "attacker", &own).map(|units| json(&units))
    };
    let units = own(json!([])).unwrap();
    assert_integers(&units, "");
    let ids: Vec<_> = units.as_array().unwrap().iter().map(|u| u["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["attacker-1", "attacker-2", "attacker-3", "attacker-4", "attacker-5"]);
    assert!(units.as_array().unwrap().iter().all(|u| u["hex"] == Value::Null && u.get("hex").is_some()));

    let place = |type_id: &str| json!([{ "unitId": "attacker-5", "typeId": type_id, "hex": at(22, 1) }]);
    assert_eq!(own(place("rok-m3")).unwrap()[4]["hex"], at(22, 1));
    assert_eq!(own(place("rok-reg")), Err("deployment"));
}

#[test]
fn arguments_that_name_nothing_are_refused() {
    let n = SHIPPED.maps[0].el.len();
    let (free, items) = (vec![0; n], SHIPPED.nations[0].items.len());
    assert_eq!(can_place("dabu", "attacker", "rok", 1, 26 + 3 * COLS, &free), Ok(true));
    assert_eq!(can_place("moon", "attacker", "rok", 1, 0, &free), Err("map"));
    assert_eq!(can_place("dabu", "north", "rok", 1, 0, &free), Err("side"));
    assert_eq!(can_place("dabu", "attacker", "usa", 1, 0, &free), Err("nation"));
    for item in [-1, items as i32, i32::MAX] {
        assert_eq!(can_place("dabu", "attacker", "rok", item, 0, &free), Err("item"), "{item}");
    }
    for hex in [-1, n as i32, i32::MIN] {
        assert_eq!(can_place("dabu", "attacker", "rok", 1, hex, &free), Err("hex"), "{hex}");
        assert_eq!(dist("dabu", 0, hex), Err("hex"), "{hex}");
        assert_eq!(dist("dabu", hex, 0), Err("hex"), "{hex}");
    }
    for len in [0, n - 1, n + 1] {
        assert_eq!(can_place("dabu", "attacker", "rok", 1, 0, &vec![0; len]), Err("occ"), "{len}");
    }
    assert_eq!(auto_deploy("dabu", "attacker", "rok", &[0, items as u8]), Err("item"));
    assert_eq!(zone("dabu", "Attacker"), Err("side"));
    assert_eq!(ai_pick("", 100), Err("nation"));
    assert_eq!(ai_pick("rok", -5), Ok(vec![0; items]));

    let mut picks = vec![0; items];
    assert_eq!(build_roster_json("rok", &picks[1..]), Err("picks"));
    picks[1] = SHIPPED.nations[0].items[1].max + 1;
    assert_eq!(build_roster_json("rok", &picks), Err("picks"));
    for own in ["", "[]", "{}", r#"{"faction":"rok"}"#, r#"{"faction":7}"#] {
        assert!(deploy_units_json("dabu", "attacker", own).is_err(), "{own}");
    }
}

/// The credits of a match come from the screens and the server: what does not fit is refused, never another number.
#[test]
fn credits_are_those_of_the_nation_or_an_error() {
    assert_eq!(credits("ija", "defender", 100), Ok(115));
    assert_eq!(credits("ija", "attacker", 100), Ok(130));
    assert_eq!(credits("ija", "defender", 65_535), Ok(75_365));
    for base in [-1, 65_536, i32::MIN, i32::MAX] {
        assert_eq!(credits("ija", "defender", base), Err("number"), "{base}");
        assert_eq!(credits("rok", "attacker", base), Err("number"), "{base}");
    }
    assert_eq!(credits("usa", "defender", 100), Err("nation"));
    assert_eq!(credits("ija", "north", 100), Err("side"));
}

/// The names go to the map, the side and the nation that they stand for: on every hex the boundary gives what the core does.
#[test]
fn places_and_distances_are_those_of_the_core() {
    let maps = [("dabu", MapId::Dabu), ("baek", MapId::Baek), ("hoeng", MapId::Hoeng)];
    let nations = [("rok", NationId::Rok), ("kpa", NationId::Kpa), ("pva", NationId::Pva), ("ija", NationId::Ija)];
    for (map, id) in maps {
        let m = prep_map(SHIPPED.maps.iter().find(|m| m.id == id).unwrap());
        let occ: Vec<u8> = (0..m.n()).map(|i| (i % 3 == 0) as u8).collect();
        let hexes = || 0..m.n() as i32;
        for (name, side) in [("attacker", Side::Attacker), ("defender", Side::Defender)] {
            let (first, last) = deploy::zone(&m, side);
            assert_eq!(zone(map, name), Ok(vec![first, last]), "{map} {name}");
            for (nation, key) in nations {
                let items = SHIPPED.nations.iter().find(|n| n.key == key).unwrap().items;
                for (it, k) in items.iter().zip(0..) {
                    for i in hexes() {
                        let want = deploy::can_place(&m, side, it, i as Hex, &occ);
                        assert_eq!(can_place(map, name, nation, k, i, &occ), Ok(want), "{map} {name} {nation} {} {i}", it.id);
                    }
                }
            }
        }
        for a in hexes() {
            for b in hexes() {
                assert_eq!(dist(map, a, b), Ok(hex::dist(&m, a as Hex, b as Hex)), "{map} {a} {b}");
            }
        }
    }
}
