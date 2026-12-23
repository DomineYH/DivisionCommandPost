//! The cost of a step at real marching speeds, and the cheapest path.

use crate::battle::Env;
use crate::coef::*;
use crate::fx::Fx;
use crate::state::{Hex, State, Unit, UnitIx};
use crate::types::{Mobility, Terrain, WxKind};
use crate::units::{item, nation};

/// Minutes of one step as an exact fraction. Rounding happens once, after the multiplier (ADR 0001, decision 1).
pub struct Cost {
    num: i128,
    den: i128,
}

impl Cost {
    pub fn minutes(&self, mult: i64) -> Fx {
        Fx::ratio_wide(self.num * mult as i128, self.den)
    }
    /// The tick on which the step arrives, counting the one on which it starts.
    pub fn ticks(&self, mult: i64) -> i32 {
        let n = self.num * mult as i128 * TICKS_PER_MIN as i128;
        i32::try_from(-(-n).div_euclid(self.den)).expect("step ticks exceed i32")
    }
}

/// A datum with at most two decimals, in exact hundredths.
fn centi(x: Fx) -> i64 {
    x.mul_int(100).round()
}

/// The cost of stepping from one hex to a neighbor, or `None` if the unit cannot.
pub fn hex_minutes(env: &Env, s: &State, u: &Unit, from: Hex, to: Hex) -> Option<Cost> {
    let (from, to) = (from as usize, to as usize);
    let (m, it, nat) = (&env.map, item(env, s, u), nation(env, s, u.side));
    let (ter, mv, k) = (m.ter[to], it.mv, s.wx.k);
    let foot = mv == Mobility::Foot;
    let road = m.rd[to] != 0 && m.rd[from] != 0;
    if ter == Terrain::Sea {
        return None;
    }
    if ter == Terrain::River && !road {
        return foot.then_some(Cost { num: RIVER_FOOT_MIN as i128, den: 1 });
    }
    let snow = k == WxKind::Snow || env.scn().snow;
    let by_rain = |[rain, storm]: [i64; 2]| match k {
        WxKind::Rain => rain,
        WxKind::Storm => storm,
        _ => 100,
    };
    let when = |on: bool, pct: i64| if on { pct } else { 100 };
    // Speed in km/h: the product of five numbers in hundredths.
    let factors = if road {
        let night = if nat.nmove { 100 } else { ROAD_NIGHT };
        [centi(it.vr), 100, by_rain([ROAD_RAIN, ROAD_STORM]), when(snow, ROAD_SNOW), when(s.night, night)]
    } else {
        let ground = if foot && ter == Terrain::Mountain { centi(nat.mtnf) } else { OFF_TER[mv as usize][ter as usize] };
        let wheel = mv == Mobility::Truck || mv == Mobility::Horse;
        let on_snow = if wheel { OFF_SNOW_WHEEL } else { OFF_SNOW };
        let night = if nat.nmove { OFF_NIGHT_NMOVE } else { OFF_NIGHT };
        [centi(it.vo), ground, by_rain(OFF_WET[mv as usize]), when(snow, on_snow), when(s.night, night)]
    };
    let speed: i128 = factors.iter().map(|&f| f as i128).product();
    if speed == 0 {
        return None;
    }
    // What is added to the marching time, in 1/10000 minutes.
    let up = (m.raw.el[to] as i64 - m.raw.el[from] as i64).max(0);
    let climb = if foot || mv == Mobility::Horse { CLIMB_FOOT } else { CLIMB_VEHICLE };
    let mut extra = up * climb * when(road, CLIMB_ROAD);
    if m.st[to] != 0 && !road {
        let ford = if foot { STREAM_FOOT_MIN } else { STREAM_MIN };
        extra += ford * 10_000;
    }
    let march = HEX_MIN_AT_1KMH as i128 * 100i128.pow(5);
    Some(Cost { num: march * 10_000 + extra as i128 * speed, den: speed * 10_000 })
}

/// Where a path of the unit begins: a step under way is finished first.
pub fn start_of(u: &Unit) -> Hex {
    u.next.or(u.idx).expect("a living unit stands on a hex")
}

/// Binary heap on the cost alone. Equal costs leave in the order of the TypeScript engine's heap, which decides between
/// paths of the same cost (ADR 0001, decision 5).
#[derive(Default)]
struct Heap(Vec<(Fx, Hex)>);

impl Heap {
    fn push(&mut self, x: (Fx, Hex)) {
        let h = &mut self.0;
        let mut i = h.len();
        h.push(x);
        while i > 0 {
            let parent = (i - 1) / 2;
            if h[parent].0 <= h[i].0 {
                break;
            }
            h.swap(parent, i);
            i = parent;
        }
    }

    fn pop(&mut self) -> Option<(Fx, Hex)> {
        let h = &mut self.0;
        if h.is_empty() {
            return None;
        }
        let top = h.swap_remove(0);
        let mut i = 0;
        loop {
            let mut least = i;
            for child in [2 * i + 1, 2 * i + 2] {
                if child < h.len() && h[child].0 < h[least].0 {
                    least = child;
                }
            }
            if least == i {
                return Some(top);
            }
            h.swap(least, i);
            i = least;
        }
    }
}

/// The cheapest path, without the hex it starts from. Hexes of the side's contacts are closed and those around them cost
/// double. `to_enemy` opens `dest` and stops the path just before it.
pub fn path_to(env: &Env, s: &State, u: UnitIx, dest: Hex, to_enemy: bool) -> Option<Vec<Hex>> {
    search(env, s, u, dest, to_enemy, [CONTACT_MULT, 1])
}

/// The same for a unit that would rather not be met: it goes two hexes and more from the contacts where that is not too far.
pub fn path_around(env: &Env, s: &State, u: UnitIx, dest: Hex, to_enemy: bool) -> Option<Vec<Hex>> {
    search(env, s, u, dest, to_enemy, AROUND_MULT)
}

/// `beside` and `two_away` are how many times more a step costs into a hex next to a contact and two hexes from one.
fn search(env: &Env, s: &State, u: UnitIx, dest: Hex, to_enemy: bool, [beside, two_away]: [i64; 2]) -> Option<Vec<Hex>> {
    let (m, unit) = (&env.map, &s.units[u as usize]);
    let start = start_of(unit);
    let (mut blocked, mut near) = (vec![false; m.n()], vec![1; m.n()]);
    for (_, c) in s.mem[unit.side as usize].iter() {
        blocked[c.idx as usize] = true;
        for &j in &m.nb[c.idx as usize] {
            near[j as usize] = beside;
            m.nb[j as usize].iter().for_each(|&k| near[k as usize] = two_away.max(near[k as usize]));
        }
    }
    if to_enemy {
        blocked[dest as usize] = false;
    } else if blocked[dest as usize] {
        return None;
    }
    if start == dest {
        return Some(Vec::new());
    }
    let mut best: Vec<Option<Fx>> = vec![None; m.n()];
    let mut prev = vec![start; m.n()];
    let mut heap = Heap::default();
    best[start as usize] = Some(Fx::ZERO);
    heap.push((Fx::ZERO, start));
    while let Some((d, i)) = heap.pop() {
        if best[i as usize].is_some_and(|b| d > b) {
            continue;
        }
        if i == dest {
            break;
        }
        for &j in &m.nb[i as usize] {
            // No step takes less than no time, so a hex reached by now cannot be reached sooner from here.
            if blocked[j as usize] || best[j as usize].is_some_and(|b| b <= d) {
                continue;
            }
            let Some(cost) = hex_minutes(env, s, unit, i, j) else { continue };
            let total = d + cost.minutes(if j != dest { near[j as usize] } else { 1 });
            if best[j as usize].is_none_or(|b| total < b) {
                best[j as usize] = Some(total);
                prev[j as usize] = i;
                heap.push((total, j));
            }
        }
    }
    best[dest as usize]?;
    let mut path = Vec::new();
    let mut i = dest;
    while i != start {
        path.push(i);
        i = prev[i as usize];
    }
    path.reverse();
    if to_enemy {
        path.pop();
    }
    Some(path)
}

