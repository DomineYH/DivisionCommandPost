//! What the rules take for granted about any data set, checked on each, and the values of `CATALOG` against the results
//! of the stat formulas. `catalog.test.ts` holds `catalog-notes.json` to those results; here the fields are named by hand,
//! so a field that the generator fills from the wrong column does not pass.

use super::kit::bytes;
use crate::canon::Canon;
use crate::data::{CATALOG, DEMO, DataSet};
use crate::deploy::{ai_pick, auto_deploy, build_roster, can_place};
use crate::fx::Fx;
use crate::hex::prep_map;
use crate::types::{Nation, SIDES, UnitItem, UnitKind};
use serde_json::Value;

const DATA_SETS: [(&str, &DataSet); 2] = [("demo", &DEMO), ("catalog", &CATALOG)];
/// What the product gives a side to spend: the defender or a league side, and the attacker.
const CREDITS: [i32; 2] = [100, 130];

fn nations() -> impl Iterator<Item = (String, &'static Nation)> {
    DATA_SETS.into_iter().flat_map(|(name, d)| d.nations.iter().map(move |n| (format!("{name} {:?}", n.key), n)))
}

fn is_hundredths(x: Fx) -> bool {
    x == Fx::ratio(x.mul_int(100).round(), 100)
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
        for credits in CREDITS {
            assert!(ai_pick(n, credits).iter().zip(n.items).any(|(&k, it)| k > 0 && it.id == "reg"), "{label} {credits}");
        }
    }
}

#[test]
fn every_unit_finds_a_legal_hex_on_every_map() {
    for (label, d) in DATA_SETS {
        for m in d.maps.iter().map(prep_map) {
            for (n, side) in d.nations.iter().flat_map(|n| SIDES.map(|side| (n, side))) {
                for credits in CREDITS {
                    let roster = build_roster(n, &ai_pick(n, credits));
                    let items: Vec<&UnitItem> = roster.iter().map(|e| &n.items[e.item as usize]).collect();
                    let mut occ = vec![0; m.n()];
                    for (t, at) in items.iter().zip(auto_deploy(&m, side, &items)) {
                        let label = format!("{label} {:?} {:?} {side:?} {credits} {}", m.raw.id, n.key, t.id);
                        let i = usize::try_from(at).expect(&label);
                        assert!(can_place(&m, side, t, i, &occ), "{label}");
                        occ[i] = 1;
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

/// Names, structure and texts stay those of the demo, but for the texts that contradict the records.
#[test]
fn catalog_differs_from_the_demo_in_values_and_six_texts() {
    let mut changed = Vec::new();
    for (new, old) in CATALOG.nations.iter().zip(DEMO.nations) {
        let heads = [new, old].map(|n| (n.key, n.name, n.force, n.era, n.div, n.regs, n.blurb, n.ai, n.items.len(), n.traits.len()));
        assert_eq!(heads[0], heads[1]);
        changed.extend(new.traits.iter().zip(old.traits).filter(|(a, b)| a != b).map(|(a, _)| (new.key, "", *a)));
        for (a, b) in new.items.iter().zip(old.items) {
            assert_eq!((a.id, a.n, a.un, a.t, a.sz, a.cnt), (b.id, b.n, b.un, b.t, b.sz, b.cnt));
            if a.d != b.d {
                changed.push((new.key, a.id, a.d));
            }
        }
    }
    use crate::types::NationId::*;
    let places: Vec<_> = changed.iter().map(|&(n, id, _)| (n, id)).collect();
    // Two of the six are in the text of the ROK regiment.
    assert_eq!(places, [(Rok, ""), (Rok, "reg"), (Kpa, "su76"), (Kpa, "t34"), (Pva, "")]);
    let text = |n, id| changed.iter().find(|x| (x.0, x.1) == (n, id)).unwrap().2;
    assert!(!text(Rok, "").contains("빠르다"));
    assert!(!text(Rok, "reg").contains("800명") && text(Rok, "reg").contains("3.5인치"));
    assert!(text(Kpa, "su76").contains("16대") && text(Kpa, "t34").contains("13대"));
    assert!(text(Pva, "").contains("북한군"));
}
