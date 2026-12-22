//! Result hashes of every module on the data that the caller gives. With `SHIPPED`, the `engines` check runs them natively
//! and in WASM and compares. With `FIXED` they are the golden hashes (tests/golden.rs); maps, weather and deployment get the
//! inputs of the fixtures of tests/parity.rs there.

use crate::battle::{Battle, Setup, SideSetup, UnitSetup};
use crate::canon::{Canon, sha256_hex};
use crate::data::{DataSet, FIXED};
use crate::deploy::{ai_pick, auto_deploy, build_roster, can_place};
use crate::fx::{Fx, pow_neg09, pow09, round_div};
use crate::hex::{Map, dist, los, prep_map};
use crate::rng::Rng;
use crate::state::{Commander, Hex};
use crate::types::{MapId, Mobility, NationId, SIDES, Side, UnitItem};
use crate::weather::gen_weather;

/// One `name hash` line per module.
pub fn core_hashes(data: &'static DataSet) -> String {
    let maps: Vec<Map> = data.maps.iter().map(prep_map).collect();
    let (dabu, dabu_views) = battle(data, MapId::Dabu, [NationId::Rok, NationId::Kpa]);
    let (baek, baek_views) = battle(data, MapId::Baek, [NationId::Rok, NationId::Pva]);
    let (hoeng, hoeng_views) = battle(data, MapId::Hoeng, [NationId::Pva, NationId::Rok]);
    let lines = [
        ("fx", fx()),
        ("rng", rng()),
        ("data", bytes(data)),
        ("hex.dabu", hex(&maps[0])),
        ("hex.baek", hex(&maps[1])),
        ("hex.hoeng", hex(&maps[2])),
        ("weather", weather(data)),
        ("deploy", deploy(data, &maps)),
        ("battle.dabu", dabu),
        ("battle.baek", baek),
        ("battle.hoeng", hoeng),
        ("view.dabu", dabu_views),
        ("view.baek", baek_views),
        ("view.hoeng", hoeng_views),
    ];
    lines.iter().map(|(name, b)| format!("{name} {}\n", sha256_hex(b))).collect()
}

/// What the attacker has to spend when the defender has `credits`: 1.3 times as much, like `creditsFor` in
/// `src/api/fake/battle.ts`.
pub const fn attacker_credits(credits: i32) -> i32 {
    round_div(credits as i64 * 13, 10) as i32
}

/// The battle that the TypeScript tests set up as `portSetup`: both sides buy and deploy automatically, the attacker with
/// 1.3 times the credits. For tests and probes, like `deployed`: the product does not make its `Setup` here. The units are
/// bought from `data`, so the battle must get the same one.
pub fn auto_setup_of(
    data: &DataSet,
    map: MapId,
    nations: [NationId; 2],
    seed: u32,
    credits: i32,
    commanders: [Commander; 2],
) -> Setup {
    bought_setup_of(data, map, nations, seed, [attacker_credits(credits), credits], commanders)
}

/// `auto_setup_of` with what each side has to spend: attacker, defender.
pub fn bought_setup_of(
    data: &DataSet,
    map: MapId,
    nations: [NationId; 2],
    seed: u32,
    credits: [i32; 2],
    commanders: [Commander; 2],
) -> Setup {
    let picks = SIDES.map(|side| ai_pick(&data.nations[nations[side as usize] as usize], credits[side as usize]));
    deployed_of(data, map, nations, seed, picks, commanders)
}

/// `auto_setup_of` the data of the tests.
pub fn auto_setup(map: MapId, nations: [NationId; 2], seed: u32, credits: i32, commanders: [Commander; 2]) -> Setup {
    auto_setup_of(&FIXED, map, nations, seed, credits, commanders)
}

/// Both sides deploy their picks from `FIXED` automatically. Units are `u1`, `u2`, ...
pub fn deployed(map: MapId, nations: [NationId; 2], seed: u32, picks: [Vec<u8>; 2], commanders: [Commander; 2]) -> Setup {
    deployed_of(&FIXED, map, nations, seed, picks, commanders)
}

fn deployed_of(
    data: &DataSet,
    map: MapId,
    nations: [NationId; 2],
    seed: u32,
    picks: [Vec<u8>; 2],
    commanders: [Commander; 2],
) -> Setup {
    let m = prep_map(&data.maps[map as usize]);
    let mut units = Vec::new();
    for (side, picks) in SIDES.into_iter().zip(&picks) {
        let n = &data.nations[nations[side as usize] as usize];
        let roster = build_roster(n, picks);
        let items: Vec<&UnitItem> = roster.iter().map(|e| &n.items[e.item as usize]).collect();
        for (e, at) in roster.into_iter().zip(auto_deploy(&m, side, &items)) {
            let id = format!("u{}", units.len() + 1);
            units.push(UnitSetup { id, side, item: e.item, name: e.name, grp: e.grp, idx: at.try_into().ok() });
        }
    }
    let side = |side: Side| SideSetup { nation: nations[side as usize], commander: commanders[side as usize] };
    Setup { map, seed, sides: SIDES.map(side), units }
}

fn bytes(x: &impl Canon) -> Vec<u8> {
    let mut out = Vec::new();
    x.put(&mut out);
    out
}

fn fx() -> Vec<u8> {
    let mut out = Vec::new();
    let mut rng = Rng::from_seed(46);
    for _ in 0..10_000 {
        // Operands in about [-2^15, 2^15), so no product or quotient leaves the range.
        let mut operand = || (rng.unit() - Fx::HALF).mul_int(1 << 16);
        let (a, b) = (operand(), operand());
        (a * b).put(&mut out);
        (a / if b.floor() == 0 { Fx::ONE } else { b }).put(&mut out);
        a.div_int(60).put(&mut out);
        [a.floor(), a.ceil(), a.round(), round_div(a.raw(), 1000)].put(&mut out);
    }
    let edges = [0, 1 << 16, 1 << 48, i64::MAX, 9_277_642_512, 9_277_642_513].map(Fx::from_raw);
    // 2^-6 to 2^6, evenly over the octaves.
    let spread = (0..10_000).map(|i| Fx::from_raw((rng.next_u32() as i64 | 1 << 32) << (i % 12) >> 6));
    for r in edges.into_iter().chain(spread) {
        (pow09(r), pow_neg09(r)).put(&mut out);
    }
    out
}

fn rng() -> Vec<u8> {
    let mut out = Vec::new();
    for seed in [0, 1, 99, 12345, 987_654_321, u32::MAX] {
        let mut rng = Rng::from_seed(seed);
        for n in 1..=10_000 {
            (rng.unit(), rng.below(n)).put(&mut out);
        }
        rng.put(&mut out);
    }
    out
}

fn hex(m: &Map) -> Vec<u8> {
    let mut out = bytes(m);
    let mut rng = Rng::from_seed(99);
    for _ in 0..3000 {
        let (a, b) = (rng.below(m.n() as u32) as Hex, rng.below(m.n() as u32) as Hex);
        (dist(m, a, b), los(m, a, b)).put(&mut out);
    }
    out
}

fn weather(data: &DataSet) -> Vec<u8> {
    let mut out = Vec::new();
    for scn in data.scenarios {
        for seed in (0..98).chain([12345, 987_654_321]) {
            let mut rng = Rng::from_seed(seed);
            (gen_weather(scn, &mut rng, 13), rng).put(&mut out);
        }
    }
    out
}

fn deploy(data: &DataSet, maps: &[Map]) -> Vec<u8> {
    let mut out = Vec::new();
    for n in data.nations {
        for credits in 0..=260 {
            ai_pick(n, credits).put(&mut out);
        }
        let all = n.items.iter().map(|it| it.max).collect();
        let crowd = n.items.iter().map(|it| if it.id == "hq" || it.id == "reg" { 1 } else { 6 }).collect();
        for picks in [ai_pick(n, 40), ai_pick(n, 100), ai_pick(n, 130), ai_pick(n, 250), all, crowd] {
            let roster = build_roster(n, &picks);
            roster.put(&mut out);
            let items: Vec<&UnitItem> = roster.iter().map(|e| &n.items[e.item as usize]).collect();
            for m in maps {
                SIDES.map(|side| auto_deploy(m, side, &items)).put(&mut out);
            }
        }
    }
    for mv in [Mobility::Foot, Mobility::Truck, Mobility::Horse, Mobility::Track] {
        let t = data.nations.iter().flat_map(|n| n.items).find(|t| t.mv == mv).expect("every mobility is in use");
        for m in maps {
            let free = vec![0; m.n()];
            SIDES.map(|side| m.hexes().map(|i| can_place(m, side, t, i, &free)).collect::<Vec<_>>()).put(&mut out);
        }
    }
    out
}

/// Six hours between two built-in AIs: the hashes of every hour and of the end, and what both sides are told every hour.
fn battle(data: &'static DataSet, map: MapId, nations: [NationId; 2]) -> (Vec<u8>, Vec<u8>) {
    let setup = auto_setup_of(data, map, nations, 12345, 100, [Commander::Builtin; 2]);
    let mut b = Battle::new(data, &setup).expect("a legal setup");
    let (mut hashes, mut views) = (String::new(), Vec::new());
    for _ in 0..6 {
        (0..60).for_each(|_| b.step());
        hashes += &b.hash();
        for side in SIDES {
            (b.view(side), b.take_side(side)).put(&mut views);
        }
    }
    hashes += &b.hash();
    (hashes.into_bytes(), views)
}
