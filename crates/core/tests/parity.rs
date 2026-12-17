//! The core against values taken from the TypeScript engine. `src/engine/core-fixtures.test.ts` writes the fixtures
//! and keeps them equal to that engine; nothing here generates an expected value.

use rules_core::data::DEMO;
use rules_core::fx::{Fx, pow_neg09, pow09};
use rules_core::rng::Rng;
use rules_core::types::*;
use serde_json::{Value, json};

fn fixture(name: &str) -> Value {
    let path = format!("{}/tests/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn rows(v: &Value) -> &[Value] {
    v.as_array().unwrap()
}

fn int(v: &Value) -> i64 {
    v.as_i64().unwrap()
}

/// The TypeScript spelling of a fieldless enum value.
fn key(x: impl std::fmt::Debug) -> String {
    format!("{x:?}").to_lowercase()
}

#[test]
fn rng_stream() {
    for f in rows(&fixture("rng")) {
        let seed = int(&f["seed"]) as u32;
        let mut r = Rng::from_seed(seed);
        for x in rows(&f["u32"]) {
            assert_eq!(r.unit().raw(), int(x), "seed {seed}");
        }
        for x in rows(&f["below"]) {
            assert_eq!(r.below(int(&x[0]) as u32) as i64, int(&x[1]), "seed {seed}");
        }
        assert_eq!(r.state() as i64, int(&f["state"]), "seed {seed}");
    }
}

#[test]
fn pow_within_tolerance() {
    let f = fixture("num");
    let (mut worst, mut worst_usual) = (0, 0);
    for row in rows(&f["pow"]) {
        let r = int(&row[0]);
        for (got, want) in [(pow09(Fx::from_raw(r)), int(&row[1])), (pow_neg09(Fx::from_raw(r)), int(&row[2]))] {
            let off = (got.raw() - want).abs();
            assert!(off <= 2 + (want >> 38), "r raw {r}: {} vs {want}", got.raw());
            worst = worst.max(off);
            if (Fx::ratio(1, 10)..=Fx::from_int(10)).contains(&Fx::from_raw(r)) {
                worst_usual = worst_usual.max(off);
            }
        }
    }
    println!("pow: {} rows x 2, max difference {worst} raw, {worst_usual} raw for r in [0.1, 10]", rows(&f["pow"]).len());
}

#[test]
fn demo_data() {
    let unit = |t: &UnitItem| {
        json!({
            "id": t.id, "n": t.n, "un": t.un, "t": key(t.t), "sz": t.sz, "cnt": t.cnt, "men": t.men,
            "sa": t.sa.raw(), "ha": t.ha.raw(), "df": t.df.raw(), "arm": t.arm, "mv": key(t.mv),
            "vr": t.vr.raw(), "vo": t.vo.raw(), "emp": t.emp, "spot": t.spot, "rng": t.rng, "fp": t.fp.raw(),
            "ammo": t.ammo, "cost": t.cost, "max": t.max, "d": t.d,
        })
    };
    let nation = |n: &Nation| {
        json!({
            "key": key(n.key), "name": n.name, "force": n.force, "era": n.era, "div": n.div, "regs": n.regs,
            "night": n.night.raw(), "supply": n.supply.raw(), "stealth": n.stealth, "mtnf": n.mtnf.raw(), "nmove": n.nmove,
            "hold": n.hold, "blurb": n.blurb, "traits": n.traits, "items": n.items.iter().map(unit).collect::<Vec<_>>(),
            "ai": n.ai.iter().map(|&i| n.items[i as usize].id).collect::<Vec<_>>(),
        })
    };
    let scenario = |s: &Scenario| {
        let c = &s.clim;
        json!({
            "date": s.date, "nf": s.nf, "nt": s.nt, "snow": s.snow, "pair": s.pair.map(key), "hist": s.hist,
            "clim": {
                "hi": c.hi, "lo": c.lo, "wet": c.wet.raw(), "keep": c.keep.raw(), "heavy": c.heavy.raw(), "fog": c.fog.raw(), "txt": c.txt,
            },
        })
    };
    let map = |m: &RawMap| {
        let objs: Vec<_> = m.objs.iter().map(|o| json!({ "n": o.n, "q": o.q, "r": o.r, "vp": o.vp })).collect();
        json!({
            "id": key(m.id), "name": m.name, "sub": m.sub, "date": m.date, "cols": m.cols, "rows": m.rows,
            "el": m.el, "ter": m.ter, "st": m.st, "rd": m.rd, "objs": objs, "towns": m.towns,
        })
    };
    let f = fixture("data");
    assert_eq!(json!(DEMO.nations.iter().map(nation).collect::<Vec<_>>()), f["nations"]);
    assert_eq!(json!(DEMO.scenarios.iter().map(scenario).collect::<Vec<_>>()), f["scenarios"]);
    let wx = |w: &WxDef| json!({ "n": w.n, "spot": w.spot.raw(), "art": w.art.raw() });
    assert_eq!(json!(DEMO.wx.iter().map(wx).collect::<Vec<_>>()), f["wx"]);
    assert_eq!(json!(DEMO.maps.iter().map(map).collect::<Vec<_>>()), f["maps"]);
    // Tables are indexed by the enum number.
    for (i, n) in DEMO.nations.iter().enumerate() {
        assert_eq!(n.key as usize, i);
    }
    for (i, m) in DEMO.maps.iter().enumerate() {
        assert_eq!(m.id as usize, i);
    }
}
