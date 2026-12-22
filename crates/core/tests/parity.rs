//! The core against the values that the TypeScript engine of M1 gave last: `fixtures/*.json`, a frozen baseline that nothing
//! here generates. Only that engine can make it again. The last commit known to have it is
//! 52564b3ee9666e7b2a8b9331a42f5af11e022973: `src/engine/core-fixtures.test.ts`, and for `fog.json` and `view.json`
//! `src/api/fake/fog.core-fixtures.test.ts`. When a rule is changed on purpose and a test here breaks, do not edit its
//! values: write down why, and delete that test with the fixture data that only it reads.

use rules_core::battle::{Battle, Env, Setup, SideSetup, UnitSetup};
use rules_core::combat::{Defender, estimate};
use rules_core::data::FIXED;
use rules_core::deploy::{ai_pick, auto_deploy, build_roster, can_place};
use rules_core::fx::{Fx, pow_neg09, pow09};
use rules_core::hex::{Map, dist, los, prep_map};
use rules_core::path::hex_minutes;
use rules_core::rng::Rng;
use rules_core::sight::{count_losses, refresh};
use rules_core::state::{Commander, Contact, Ghost, Hex, Ident, Mem, Sight, State, Unit, UnitIx};
use rules_core::types::*;
use rules_core::vision::base_range;
use rules_core::weather::gen_weather;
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

fn bits(cells: impl IntoIterator<Item = bool>) -> String {
    cells.into_iter().map(|x| if x { '1' } else { '0' }).collect()
}

/// The TypeScript spelling of a fieldless enum value.
fn key(x: impl std::fmt::Debug) -> String {
    format!("{x:?}").to_lowercase()
}

fn nation(v: &Value) -> &'static Nation {
    FIXED.nations.iter().find(|n| key(n.key) == *v).unwrap()
}

fn map_id(v: &Value) -> usize {
    FIXED.maps.iter().position(|m| key(m.id) == *v).unwrap()
}

fn side(v: &Value) -> Side {
    [Side::Attacker, Side::Defender].into_iter().find(|s| key(s) == *v).unwrap()
}

fn counts(v: &Value) -> Vec<u8> {
    rows(v).iter().map(|x| int(x) as u8).collect()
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
    assert_eq!(json!(FIXED.nations.iter().map(nation).collect::<Vec<_>>()), f["nations"]);
    assert_eq!(json!(FIXED.scenarios.iter().map(scenario).collect::<Vec<_>>()), f["scenarios"]);
    let wx = |w: &WxDef| json!({ "n": w.n, "spot": w.spot.raw(), "art": w.art.raw() });
    assert_eq!(json!(FIXED.wx.iter().map(wx).collect::<Vec<_>>()), f["wx"]);
    assert_eq!(json!(FIXED.maps.iter().map(map).collect::<Vec<_>>()), f["maps"]);
    // Tables are indexed by the enum number.
    for (i, n) in FIXED.nations.iter().enumerate() {
        assert_eq!(n.key as usize, i);
    }
    for (i, m) in FIXED.maps.iter().enumerate() {
        assert_eq!(m.id as usize, i);
    }
}

#[test]
fn prepared_maps() {
    for (raw, f) in FIXED.maps.iter().zip(rows(&fixture("hex"))) {
        let m = prep_map(raw);
        assert_eq!(bits(m.town.iter().map(|&x| x == 1)), f["townA"], "{}", f["id"]);
        assert_eq!((json!(m.cx), json!(m.cz)), (f["cx"].clone(), f["cz"].clone()), "{}", f["id"]);
        assert_eq!((json!(m.nb), json!(m.obj_idx)), (f["nb"].clone(), f["objIdx"].clone()), "{}", f["id"]);
    }
}

#[test]
fn distances() {
    for (raw, f) in FIXED.maps.iter().zip(rows(&fixture("hex"))) {
        let m = prep_map(raw);
        assert_eq!(rows(&f["pairs"]).len(), 3000);
        for p in rows(&f["pairs"]) {
            assert_eq!(dist(&m, int(&p[0]) as Hex, int(&p[1]) as Hex) as i64, int(&p[2]), "{} {p}", f["id"]);
        }
    }
}

/// Does the line pass exactly through the middle of a hex side: cube rounding errors `dx = dz > dy` at some step?
fn has_tie(m: &Map, a: Hex, b: Hex) -> bool {
    let n = dist(m, a, b) as i64;
    let (a, b) = (a.min(b) as usize, a.max(b) as usize);
    let den = 1_000_000 * n;
    (1..n).any(|i| {
        let at = |c: &[i16]| (c[a] as i64 * 1_000_000 + 1) * (n - i) + c[b] as i64 * 1_000_000 * i;
        let error = |v: i64| {
            let r = v.rem_euclid(den);
            r.min(den - r)
        };
        let (x, z) = (at(&m.cx), at(&m.cz));
        error(x) == error(z) && error(x) > error(-x - z)
    })
}

/// Line of sight differs from the TypeScript engine only where that engine's float error breaks a tie.
#[test]
fn line_of_sight_differs_only_on_ties() {
    for ((raw, f), differ) in FIXED.maps.iter().zip(rows(&fixture("hex"))).zip([6, 2, 3]) {
        let m = prep_map(raw);
        let (mut off, mut ties) = (0, 0);
        for p in rows(&f["pairs"]) {
            let (a, b) = (int(&p[0]) as Hex, int(&p[1]) as Hex);
            let tie = has_tie(&m, a, b);
            ties += tie as usize;
            if los(&m, a, b) != (int(&p[3]) == 1) {
                assert!(tie, "{}: {a}-{b} differs without a tie", f["id"]);
                off += 1;
            }
        }
        println!("los {}: {off}/3000 differ, all on a dx = dz tie ({ties} pairs have one)", f["id"]);
        assert_eq!(off, differ, "{}", f["id"]);
    }
}

/// The pairs named in ADR 0001, decision 6.
#[test]
fn line_of_sight_regressions() {
    let f = fixture("hex");
    let m = prep_map(&FIXED.maps[MapId::Dabu as usize]);
    let ts: Vec<i64> = rows(&f[0]["notable"]).iter().map(|p| int(&p[3])).collect();
    assert_eq!(ts, [0, 1, los(&m, 87, 175) as i64]);
    assert!(los(&m, 1, 120));
    assert!(!los(&m, 3, 367));
    assert!(los(&m, 120, 1), "symmetric");
}

#[test]
fn weather_exactly() {
    let f = fixture("weather");
    assert_eq!(rows(&f).len(), 300);
    for w in rows(&f) {
        let mut rng = Rng::from_seed(int(&w["seed"]) as u32);
        let got: Vec<_> = gen_weather(&FIXED.scenarios[map_id(&w["map"])], &mut rng, 13).iter().map(|x| json!([key(x.k), x.temp, x.h])).collect();
        assert_eq!(json!(got), w["wx"], "{} seed {}", w["map"], w["seed"]);
        assert_eq!(rng.state() as i64, int(&w["state"]), "{} seed {}", w["map"], w["seed"]);
    }
}

#[test]
fn ai_picks() {
    for f in rows(&fixture("deploy")["aiPick"]) {
        assert_eq!(rows(&f["byCredits"]).len(), 261);
        for (credits, want) in rows(&f["byCredits"]).iter().enumerate() {
            assert_eq!(json!(ai_pick(nation(&f["nation"]), credits as i32)), *want, "{} {credits}", f["nation"]);
        }
    }
}

#[test]
fn rosters() {
    let f = fixture("deploy");
    assert_eq!(rows(&f["buildRoster"]).len(), 12);
    for f in rows(&f["buildRoster"]) {
        let n = nation(&f["nation"]);
        let got: Vec<_> = build_roster(n, &counts(&f["picks"])).iter().map(|e| json!([n.items[e.item as usize].id, e.name, e.grp])).collect();
        assert_eq!(json!(got), f["roster"], "{} {}", f["nation"], f["picks"]);
    }
}

#[test]
fn automatic_deployment() {
    let f = fixture("deploy");
    assert_eq!(rows(&f["autoDeploy"]).len(), 144);
    for f in rows(&f["autoDeploy"]) {
        let (m, n) = (prep_map(&FIXED.maps[map_id(&f["map"])]), nation(&f["nation"]));
        let roster = build_roster(n, &counts(&f["picks"]));
        let items: Vec<&UnitItem> = roster.iter().map(|e| &n.items[e.item as usize]).collect();
        let label = format!("{} {} {} {}", f["map"], f["nation"], f["side"], f["picks"]);
        assert_eq!(json!(auto_deploy(&m, side(&f["side"]), &items)), f["idx"], "{label}");
    }
}

#[test]
fn placeable_hexes() {
    let f = fixture("deploy");
    assert_eq!(rows(&f["canPlace"]).len(), 24);
    for f in rows(&f["canPlace"]) {
        let m = prep_map(&FIXED.maps[map_id(&f["map"])]);
        let t = FIXED.nations.iter().flat_map(|n| n.items).find(|t| key(t.mv) == f["mv"]).unwrap();
        let free = vec![0; m.n()];
        let cells = bits(m.hexes().map(|i| can_place(&m, side(&f["side"]), t, i, &free)));
        assert_eq!(cells, f["cells"], "{} {} {}", f["map"], f["side"], f["mv"]);
        let taken = vec![1; m.n()];
        assert!(m.hexes().all(|i| !can_place(&m, side(&f["side"]), t, i, &taken)));
    }
}

fn wx_kind(v: &Value) -> WxKind {
    use WxKind::*;
    [Clear, Cloud, Rain, Storm, Snow, Fog].into_iter().find(|k| key(k) == *v).unwrap()
}

/// A state whose unit `i` is item `i` of the nation.
fn one_of_each(map: MapId, nation: NationId) -> State {
    let items = FIXED.nations[nation as usize].items;
    let unit = |i: usize| UnitSetup { id: i.to_string(), side: Side::Attacker, item: i as u8, name: "".into(), grp: "".into(), idx: Some(0) };
    let side = || SideSetup { nation, commander: Commander::Manual };
    let setup = Setup { map, seed: 1, sides: [side(), side()], units: (0..items.len()).map(unit).collect() };
    Battle::new(&FIXED, &setup).unwrap().state().clone()
}

#[test]
fn step_costs() {
    let envs: Vec<Env> = FIXED.maps.iter().map(|m| Env::new(&FIXED, m.id)).collect();
    let mut states: Vec<Vec<State>> = FIXED.maps.iter().map(|m| FIXED.nations.iter().map(|n| one_of_each(m.id, n.key)).collect()).collect();
    let f = fixture("move");
    assert_eq!(rows(&f).len(), 3000);
    let (mut worst, mut closed, mut on_road, mut stream, mut up) = (0, 0, 0, 0, 0);
    for row in rows(&f) {
        let env = &envs[map_id(&row[0])];
        let s = &mut states[map_id(&row[0])][nation(&row[1]).key as usize];
        (s.wx.k, s.night) = (wx_kind(&row[3]), int(&row[4]) == 1);
        let (from, to) = (int(&row[5]) as usize, int(&row[6]) as usize);
        let cost = hex_minutes(env, s, &s.units[int(&row[2]) as usize], from as Hex, to as Hex);
        assert_eq!(cost.is_none(), row[7].is_null(), "{row}");
        let road = env.map.rd[from] != 0 && env.map.rd[to] != 0;
        on_road += road as i32;
        let Some(cost) = cost else {
            closed += 1;
            continue;
        };
        stream += (env.map.st[to] != 0 && !road) as i32;
        up += (env.map.raw.el[to] > env.map.raw.el[from]) as i32;
        let off = (cost.minutes(1).raw() - int(&row[7])).abs();
        assert!(off <= 2, "{row}: {}", cost.minutes(1).raw());
        worst = worst.max(off);
        assert_eq!(cost.ticks(1) as i64, int(&row[8]), "{row}");
    }
    println!("steps: 3000 rows, max difference {worst} raw; {closed} closed, {on_road} on roads, {stream} over streams, {up} uphill");
}

/// The example of ADR 0001, decision 1: rounding the coefficients first would give 77 ticks.
#[test]
fn a_step_that_takes_a_whole_number_of_minutes() {
    let env = Env::new(&FIXED, MapId::Dabu);
    let mut s = one_of_each(MapId::Dabu, NationId::Rok);
    (s.wx.k, s.night) = (WxKind::Clear, false);
    let infantry = s.units.iter().find(|u| FIXED.nations[0].items[u.item as usize].id == "reg").unwrap();
    let cost = hex_minutes(&env, &s, infantry, 554, 553).unwrap();
    assert_eq!((cost.minutes(2), cost.ticks(2)), (Fx::from_int(19), 76));
}

#[test]
fn spotting_ranges() {
    let env = Env::new(&FIXED, MapId::Baek);
    let f = fixture("vision");
    assert_eq!(rows(&f).len(), 36);
    let mut s = one_of_each(MapId::Baek, NationId::Rok);
    for row in rows(&f) {
        (s.wx.k, s.night) = (wx_kind(&row[2]), int(&row[1]) == 1);
        let o = s.units.iter().find(|u| FIXED.nations[0].items[u.item as usize].spot as i64 == int(&row[0])).unwrap();
        assert_eq!(base_range(&env, &s, o) as i64, int(&row[3]), "{row}");
    }
}

/// Attack, defense and ratio within a relative error of 10^-8. The fixture counts in 2^-40, strength and organization in
/// quarters of a percent.
#[test]
fn force_ratios() {
    let envs: Vec<Env> = FIXED.maps.iter().map(|m| Env::new(&FIXED, m.id)).collect();
    let mut states: Vec<State> = FIXED.maps.iter().map(|m| one_of_each(m.id, NationId::Rok)).collect();
    let model = states[0].units[0].clone();
    let f = fixture("combat");
    assert_eq!(rows(&f).len(), 2000);
    let quarters = |v: &Value| Fx::ratio(int(v), 4);
    let (mut worst, mut armor, mut town, mut river, mut crowded) = (0, 0, 0, 0, 0);
    for row in rows(&f) {
        let (env, s) = (&envs[map_id(&row[0])], &mut states[map_id(&row[0])]);
        let (a, d, friends) = (&row[3], &row[4], rows(&row[5]));
        (s.wx.k, s.night) = (wx_kind(&row[1]), int(&row[2]) == 1);
        s.sides[0].nation = nation(&a[0]).key;
        let unit = |item: &Value, idx: &Value| Unit { item: int(item) as u8, idx: Some(int(idx) as u16), ..model.clone() };
        s.units = vec![Unit { str: quarters(&a[3]), org: quarters(&a[4]), ..unit(&a[1], &a[2]) }];
        s.units.extend(friends.iter().map(|x| unit(&x[0], &x[1])));
        let item = &nation(&d[0]).items[int(&d[1]) as usize];
        let target = Defender { item, idx: int(&d[2]) as Hex, str: quarters(&d[3]), org: quarters(&d[4]), ent: int(&d[5]) as i32 };
        let e = estimate(env, s, 0, &target);
        for (got, want) in [(e.a, &row[6]), (e.d, &row[7]), (e.r, &row[8])] {
            let off = ((got.raw() << 8) - int(want)).abs();
            // In 10^-11 of the expected value.
            let off = off as i128 * 100_000_000_000 / int(want).max(1) as i128;
            assert!(off <= 1000, "{row}: {} is off by {off}e-11", got.raw());
            worst = worst.max(off);
        }
        armor += (nation(&a[0]).items[int(&a[1]) as usize].arm > 0) as i32;
        town += (env.map.town[target.idx as usize] != 0) as i32;
        river += (env.map.ter[int(&a[2]) as usize] == Terrain::River) as i32;
        crowded += (friends.len() > 3) as i32;
    }
    println!("ratios: 2000 rows x 3, max error {worst}e-11; {armor} by armor, {town} on towns, {river} out of rivers, {crowded} with over 3 friends");
}

/// What a side is shown, refresh by refresh: numbers, the order within one hex, ghosts and the losses it saw.
#[test]
fn the_sight_of_a_side() {
    let f = fixture("fog");
    let (mut times, mut jumps, mut shared, mut kept, mut oldest) = (0, 0, 0, 0, 0);
    for case in rows(&f) {
        let viewer = side(&case["side"]);
        let unit = |i: usize| {
            let side = if i == 0 { viewer } else { viewer.foe() };
            UnitSetup { id: i.to_string(), side, item: 1, name: "".into(), grp: "".into(), idx: Some(0) }
        };
        let sides = [(); 2].map(|_| SideSetup { nation: NationId::Rok, commander: Commander::Manual });
        let setup = Setup { map: MapId::Baek, seed: 1, sides, units: (0..13).map(unit).collect() };
        let mut s = Battle::new(&FIXED, &setup).unwrap().state().clone();
        let (mut sight, mut last) = (Sight::default(), 0);
        for step in rows(&case["steps"]) {
            let label = format!("{} minute {}", case["name"], step["minute"]);
            let now = int(&step["minute"]) as i32 * 4;

            let before: Vec<Fx> = s.units.iter().map(|u| u.lost).collect();
            let seen = &mut s.seen[viewer as usize];
            seen.fill(0);
            for x in rows(&step["losses"]) {
                let n = int(&x[0]) as usize;
                s.units[n].lost += Fx::ratio(int(&x[1]), 4);
                seen[n] = int(&x[2]) as u8;
            }
            count_losses(&mut sight, &s, viewer, &before);

            let entry = |x: &Value| (int(&x[0]) as UnitIx, Mem { idx: int(&x[1]) as Hex, t: now, ident: ident(&x[2]) });
            let mem: Vec<(UnitIx, Mem)> = rows(&step["mem"]).iter().map(entry).collect();
            let mut vis = vec![false; s.vis[0].len()];
            rows(&step["vis"]).iter().for_each(|i| vis[int(i) as usize] = true);
            let numbers = |sight: &Sight| sight.contacts.iter().map(|c| (c.unit, c.no)).collect::<Vec<_>>();
            let old = numbers(&sight);
            refresh(&mut sight, mem.iter().map(|(unit, c)| (*unit, c)), &vis, last, now);

            let want = &step["want"];
            let contact = |x: &Value| Contact {
                unit: int(&x[0]) as UnitIx,
                no: int(&x[1]) as u32,
                idx: int(&x[2]) as Hex,
                ident: ident(&x[3]),
            };
            let ghost = |x: &Value| Ghost { idx: int(&x[0]) as Hex, t: int(&x[1]) as i32 * 4 };
            assert_eq!(sight.contacts, rows(&want["contacts"]).iter().map(contact).collect::<Vec<_>>(), "{label}");
            assert_eq!(sight.ghosts, rows(&want["ghosts"]).iter().map(ghost).collect::<Vec<_>>(), "{label}");
            assert_eq!(sight.issued as i64, int(&want["issued"]), "{label}");
            assert_eq!(sight.seen_loss, Fx::ratio(int(&want["seenLoss"]), 4), "{label}");

            times += 1;
            jumps += (now - last > 4) as i32;
            shared += sight.contacts.windows(2).filter(|c| c[0].idx == c[1].idx).count();
            kept += numbers(&sight).iter().filter(|c| old.contains(c)).count();
            oldest = oldest.max(sight.ghosts.iter().map(|x| (now - x.t) / 4).max().unwrap_or(0));
            last = now;
        }
    }
    println!("sight: {times} refreshes, {jumps} after a jump; {shared} pairs on one hex, {kept} numbers kept, oldest ghost {oldest} minutes");
    assert!(jumps > 0 && shared > 0 && kept > 0);
    assert_eq!(oldest, 90);
}

fn ident(v: &Value) -> Option<Ident> {
    let br = [UnitKind::Inf, UnitKind::Art, UnitKind::Rec].into_iter().find(|k| key(k) == v[0])?;
    Some(Ident { br, ap: int(&v[1]) as i32, en: int(&v[2]) == 1, mv: int(&v[3]) == 1 })
}
