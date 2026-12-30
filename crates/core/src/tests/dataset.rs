//! What the rules take for granted about any data set, checked on each, and the values of `CATALOG` against the results
//! of the stat formulas. `catalog.test.ts` holds `catalog-notes.json` to those results; here the fields are named by hand,
//! so a field that the generator fills from the wrong column does not pass.

use super::kit::bytes;
use crate::canon::Canon;
use crate::data::{CATALOG, DataSet, FIXED};
use crate::deploy::{ai_pick, auto_deploy, build_roster, can_place, credits};
use crate::fx::Fx;
use crate::hex::prep_map;
use crate::state::Hex;
use crate::types::Side::{Attacker, Defender};
use crate::types::{Nation, NationId, SIDES, UnitItem, UnitKind};
use serde_json::Value;

const DATA_SETS: [(&str, &DataSet); 2] = [("fixed", &FIXED), ("catalog", &CATALOG)];
/// The credits that a room can have.
const ROOMS: [i32; 3] = [80, 100, 130];

fn nations() -> impl Iterator<Item = (String, &'static Nation)> {
    DATA_SETS.into_iter().flat_map(|(name, d)| d.nations.iter().map(move |n| (format!("{name} {:?}", n.key), n)))
}

fn is_hundredths(x: Fx) -> bool {
    x == Fx::ratio(x.mul_int(100).round(), 100)
}

#[test]
fn tables_are_indexed_by_the_enum_number() {
    for (label, d) in DATA_SETS {
        assert!(d.nations.iter().enumerate().all(|(i, n)| n.key as usize == i), "{label} nations");
        assert!(d.maps.iter().enumerate().all(|(i, m)| m.id as usize == i), "{label} maps");
    }
}

#[test]
fn values_are_in_range() {
    for (label, n) in nations() {
        assert!([n.night, n.supply, n.mtnf].into_iter().all(|x| x > Fx::ZERO && is_hundredths(x)), "{label}");
        for it in n.items {
            let label = format!("{label} {}", it.id);
            assert!(it.men >= 1 && it.df > Fx::ZERO && it.max >= 1 && it.cnt >= 1, "{label}");
            assert!(if it.t == UnitKind::Hq { it.cost == 0 } else { it.cost >= 1 }, "{label}");
            assert!(it.vr > Fx::ZERO && it.vo > Fx::ZERO, "{label}");
            assert!([it.sa, it.ha, it.df, it.fp, it.vr, it.vo].into_iter().all(|x| x >= Fx::ZERO && is_hundredths(x)), "{label}");
            assert!([it.emp, it.spot, it.rng, it.ammo].into_iter().all(|x| x >= 0), "{label}");
        }
    }
}

/// The weather turns last three hours and keep to the clock.
#[test]
fn battles_start_with_a_weather_turn() {
    for (label, d) in DATA_SETS {
        assert!(d.scenarios.iter().all(|s| s.start < 24 && s.start % 3 == 0), "{label}");
    }
}

#[test]
fn units_are_found_by_id() {
    for (label, n) in nations() {
        for (i, it) in n.items.iter().enumerate() {
            assert!(n.items[..i].iter().all(|other| other.id != it.id), "{label} {}", it.id);
        }
        let hq: Vec<_> = n.items.iter().filter(|it| it.id == "hq" || it.t == UnitKind::Hq).collect();
        assert!(hq.len() == 1 && hq[0].id == "hq" && hq[0].t == UnitKind::Hq, "{label}");
        let reg = n.items.iter().find(|it| it.id == "reg").expect("a regiment");
        assert!(reg.max as usize <= n.regs.len(), "{label}: a name for each regiment");
        assert!(n.ai.iter().all(|&i| (i as usize) < n.items.len() && n.items[i as usize].id != "hq"), "{label}");
    }
}

#[test]
fn the_built_in_ai_keeps_to_budget_and_caps() {
    for (label, n) in nations() {
        for credits in 0..=260 {
            let picks = ai_pick(n, credits);
            assert_eq!(picks.len(), n.items.len());
            let spent: i32 = picks.iter().zip(n.items).map(|(&k, it)| k as i32 * it.cost).sum();
            assert!(spent <= credits, "{label} {credits}");
            assert!(picks.iter().zip(n.items).all(|(&k, it)| k <= it.max), "{label} {credits}");
            let roster = build_roster(n, &picks);
            assert_eq!(roster.iter().filter(|e| n.items[e.item as usize].id == "hq").count(), 1, "{label} {credits}");
        }
        for credits in SIDES.into_iter().flat_map(|side| ROOMS.map(|base| credits(n, side, base))) {
            assert!(ai_pick(n, credits).iter().zip(n.items).any(|(&k, it)| k > 0 && it.id == "reg"), "{label} {credits}");
        }
    }
}

/// Rules of the game for its balance, not history (#88).
#[test]
fn two_nations_have_a_balance_value_and_the_others_have_none() {
    let values: Vec<_> = CATALOG.nations.iter().map(|n| (n.key, n.def_credit_pct, n.atk_points)).collect();
    let want = [(NationId::Rok, 100, 0), (NationId::Kpa, 100, 0), (NationId::Pva, 100, 6), (NationId::Ija, 115, 0)];
    assert_eq!(values, want);
}

#[test]
fn a_side_gets_the_credits_of_its_nation() {
    for n in CATALOG.nations {
        let defender = if n.key == NationId::Ija { [92, 115, 150] } else { ROOMS };
        assert_eq!(ROOMS.map(|base| credits(n, Defender, base)), defender, "{:?}", n.key);
        assert_eq!(ROOMS.map(|base| credits(n, Attacker, base)), [104, 130, 169], "{:?}", n.key);
    }
}

#[test]
fn the_built_in_ai_spends_the_credits_that_a_defending_ija_gets_more() {
    let ija = &CATALOG.nations[NationId::Ija as usize];
    let spent = |credits| -> i32 { ai_pick(ija, credits).iter().zip(ija.items).map(|(&k, it)| k as i32 * it.cost).sum() };
    let got = spent(credits(ija, Defender, 100));
    assert!(100 < got && got <= 115, "{got}");
}

#[test]
fn every_unit_finds_a_legal_hex_on_every_map() {
    for (label, d) in DATA_SETS {
        for m in d.maps.iter().map(prep_map) {
            for (n, side) in d.nations.iter().flat_map(|n| SIDES.map(|side| (n, side))) {
                for credits in ROOMS.map(|base| credits(n, side, base)) {
                    let roster = build_roster(n, &ai_pick(n, credits));
                    let items: Vec<&UnitItem> = roster.iter().map(|e| &n.items[e.item as usize]).collect();
                    let mut occ = vec![0; m.n()];
                    for (t, at) in items.iter().zip(auto_deploy(&m, side, &items)) {
                        let label = format!("{label} {:?} {:?} {side:?} {credits} {}", m.raw.id, n.key, t.id);
                        let i = Hex::try_from(at).expect(&label);
                        assert!(can_place(&m, side, t, i, &occ), "{label}");
                        occ[i as usize] = 1;
                    }
                }
            }
        }
    }
}

/// A decimal of the JSON file. There is no floating point here, so it is read from its digits.
fn decimal(v: &Value) -> Fx {
    let text = v.to_string();
    let (whole, frac) = text.split_once('.').unwrap_or((&text, ""));
    Fx::ratio(format!("{whole}{frac}").parse().unwrap(), 10i64.pow(frac.len() as u32))
}

#[test]
fn catalog_has_the_values_of_the_stat_formulas() {
    let notes: Value = serde_json::from_str(include_str!("../../../../src/api/core/catalog-notes.json")).unwrap();
    assert_eq!(notes["factions"].as_object().unwrap().len(), CATALOG.nations.len());
    let int = |x: i32| Fx::from_int(x);
    for n in CATALOG.nations {
        let faction = &notes["factions"][format!("{:?}", n.key).to_lowercase()];
        let traits = [
            ("night", n.night),
            ("supply", n.supply),
            ("stealth", int(n.stealth)),
            ("mtnf", n.mtnf),
            ("nmove", int(n.nmove as i32)),
            ("hold", int(n.hold)),
        ];
        assert_eq!(faction["traits"].as_object().unwrap().len(), traits.len());
        for (stat, got) in traits {
            assert_eq!(got, decimal(&faction["traits"][stat]["value"]), "{:?} {stat}", n.key);
        }
        // Only what differs from no correction at all is noted.
        let balance: Vec<_> = [("def_credit_pct", n.def_credit_pct, 100), ("atk_points", n.atk_points, 0)]
            .into_iter()
            .filter(|(_, got, none)| got != none)
            .collect();
        assert_eq!(faction["balance"].as_object().unwrap().len(), balance.len());
        for (key, got, _) in balance {
            let cell = &faction["balance"][key];
            assert_eq!((&cell["value"], &cell["status"]), (&got.into(), &"rule".into()), "{:?} {key}", n.key);
        }
        let units = &faction["periods"][0]["units"];
        assert_eq!(units.as_object().unwrap().len(), n.items.len());
        for it in n.items {
            let cells = &units[it.id];
            let stats = [
                ("men", int(it.men)),
                ("sa", it.sa),
                ("ha", it.ha),
                ("df", it.df),
                ("spot", int(it.spot)),
                ("rng", int(it.rng)),
                ("ammo", int(it.ammo)),
                ("cost", int(it.cost)),
                ("max", int(it.max as i32)),
                ("arm", int(it.arm as i32)),
                ("vr", it.vr),
                ("vo", it.vo),
                ("emp", int(it.emp)),
                ("fp", it.fp),
            ];
            // These, `mv` and `from`.
            assert_eq!(cells.as_object().unwrap().len(), stats.len() + 2);
            for (stat, got) in stats {
                assert_eq!(got, decimal(&cells[stat]["value"]), "{:?}/{} {stat}", n.key, it.id);
            }
            assert_eq!(format!("{:?}", it.mv).to_lowercase(), cells["mv"]["value"], "{:?}/{} mv", n.key, it.id);
        }
    }
}

/// The notes name the fields; the bytes have them in the order of the list. An empty field stays apart from grade 0.
#[test]
fn catalog_has_the_doctrine_of_the_stat_formulas() {
    let notes: Value = serde_json::from_str(include_str!("../../../../src/api/core/catalog-notes.json")).unwrap();
    assert_eq!(CATALOG.doctrine.len(), CATALOG.nations.len());
    for (n, got) in CATALOG.nations.iter().zip(CATALOG.doctrine) {
        let cells = &notes["factions"][format!("{:?}", n.key).to_lowercase()]["doctrine"];
        // These and `guidance`.
        assert_eq!(cells.as_object().unwrap().len(), 7);
        let cell = |key: &str| cells[key]["value"].as_i64();
        let mut want = Vec::new();
        for grade in ["night_attack", "infiltration", "collapse"] {
            cell(grade).map(|x| x as u8).put(&mut want);
        }
        for number in ["artillery_delay_min", "offensive_days"] {
            cell(number).map(|x| x as i32).put(&mut want);
        }
        cell("discretion").map(|x| x as u8).put(&mut want);
        assert_eq!(bytes(got), want, "{:?}", n.key);
    }
    let grades = |k: usize| bytes(&CATALOG.doctrine[k]);
    assert_eq!(grades(0), [0; 6]);
    // The IJA: night attack 2, infiltration 2, collapse 0.
    assert_eq!(grades(3), [1, 2, 1, 2, 1, 0, 0, 0, 0]);
}

/// Texts of the product that contradicted the records were rewritten (`docs/research/data/catalog-text.json`).
#[test]
fn catalog_texts_agree_with_the_records() {
    use crate::types::NationId::*;
    let nation = |n| &CATALOG.nations[n as usize];
    let traits = |n| nation(n).traits.join("\n");
    let text = |n, id| nation(n).items.iter().find(|it| it.id == id).unwrap().d;
    assert!(!traits(Rok).contains("빠르다"));
    assert!(!text(Rok, "reg").contains("800명") && text(Rok, "reg").contains("3.5인치"));
    assert!(text(Kpa, "su76").contains("16대") && text(Kpa, "t34").contains("13대"));
    assert!(traits(Pva).contains("북한군"));
}
