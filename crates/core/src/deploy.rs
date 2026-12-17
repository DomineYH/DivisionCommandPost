//! Before the battle: the built-in AI's picks, rosters, deployment zones, automatic deployment.
//! Reads no enemy, no vision and no random numbers.

use crate::canon::canon_struct;
use crate::fx::round_div;
use crate::hex::{Map, dist, ix, ix2};
use crate::types::{Mobility, Nation, Objective, Side, UnitItem, UnitKind};

/// How many of each item the built-in AI buys, in the order of `n.items`.
pub fn ai_pick(n: &Nation, credits: i32) -> Vec<u8> {
    let mut picks = vec![0u8; n.items.len()];
    let mut left = credits;
    for pass in 0..2 {
        for &id in n.ai {
            let it = &n.items[id as usize];
            let wanted = n.ai.iter().filter(|&&x| x == id).count() as u8;
            let cap = if pass == 0 { wanted.min(it.max) } else { it.max };
            let have = &mut picks[id as usize];
            if *have < cap && it.cost <= left {
                *have += 1;
                left -= it.cost;
            }
        }
    }
    picks
}

canon_struct! {
    pub struct RosterEntry {
        /// Index into `Nation::items`.
        pub item: u8,
        pub name: String,
        /// Regiment, or empty.
        pub grp: String,
    }
}

/// Units for `picks` (counts in the order of `n.items`). There is always exactly one headquarters.
pub fn build_roster(n: &Nation, picks: &[u8]) -> Vec<RosterEntry> {
    let mut out = Vec::new();
    for (item, it) in n.items.iter().enumerate() {
        let count = if it.id == "hq" { 1 } else { picks[item] };
        for i in 0..count as usize {
            for j in 0..it.cnt {
                let (name, grp) = match it.id {
                    "reg" => (format!("{} {}대대", n.regs[i], j + 1), n.regs[i]),
                    "hq" => (format!("{} 본부", n.div), ""),
                    _ if it.max > 1 => (format!("{} {}", it.un, i + 1), ""),
                    _ => (it.un.to_string(), ""),
                };
                out.push(RosterEntry { item: item as u8, name, grp: grp.to_string() });
            }
        }
    }
    out
}

/// First and last row a side may deploy in.
pub fn zone(m: &Map, side: Side) -> (i32, i32) {
    match side {
        Side::Attacker => (0, 3),
        Side::Defender => (7, m.raw.rows - 1),
    }
}

pub fn passable(m: &Map, t: &UnitItem, i: usize) -> bool {
    let (road, foot) = (m.rd[i] != 0, t.mv == Mobility::Foot);
    match m.ter[i] {
        4 => false,
        2 | 3 => road || foot,
        _ => true,
    }
}

/// `occ` is nonzero where a unit already stands.
pub fn can_place(m: &Map, side: Side, t: &UnitItem, i: usize, occ: &[u8]) -> bool {
    let (first, last) = zone(m, side);
    (first..=last).contains(&m.row(i)) && occ[i] == 0 && m.ter[i] < 3 && passable(m, t, i)
}

/// The best of `items` by `score`; the first one wins a tie.
fn best_by<T, S: Ord>(items: impl Iterator<Item = T>, score: impl Fn(&T) -> S) -> Option<T> {
    let mut best: Option<(S, T)> = None;
    for x in items {
        let s = score(&x);
        if best.as_ref().is_none_or(|(b, _)| s > *b) {
            best = Some((s, x));
        }
    }
    best.map(|(_, x)| x)
}

struct Deployment<'a> {
    m: &'a Map,
    side: Side,
    items: &'a [&'a UnitItem],
    /// Objectives with their hexes, most valuable first.
    objs: Vec<(&'static Objective, usize)>,
    /// Column of the objectives' center of value.
    cq: i32,
    at: Vec<Option<usize>>,
    occ: Vec<u8>,
}

impl Deployment<'_> {
    /// Unit numbers of one kind.
    fn by(&self, t: UnitKind) -> Vec<usize> {
        (0..self.items.len()).filter(|&u| self.items[u].t == t).collect()
    }

    /// Infantry first, then engineers.
    fn line(&self) -> Vec<usize> {
        [self.by(UnitKind::Inf), self.by(UnitKind::Eng)].concat()
    }

    fn obj(&self, i: usize) -> &'static Objective {
        self.objs[i % self.objs.len()].0
    }

    /// Puts unit `u` on the placeable hex nearest to `i`. Guns and vehicles count a mountain as half a hex farther.
    fn put(&mut self, u: usize, i: usize) {
        let (m, t) = (self.m, self.items[u]);
        let dist2 = |j: &usize| {
            let rough = m.ter[*j] == 2 && t.t != UnitKind::Inf && t.t != UnitKind::Rec;
            2 * dist(m, i, *j) + rough as i32
        };
        let free = (0..m.n()).filter(|&j| can_place(m, self.side, t, j, &self.occ));
        if let Some(j) = best_by(free, |j| -dist2(j)) {
            self.at[u] = Some(j);
            self.occ[j] = 1;
        }
    }

    /// The road hex of the zone nearest to `i` if it is within `radius`, else `i`.
    fn road_near(&self, i: usize, radius: i32) -> usize {
        let m = self.m;
        let (first, last) = zone(m, self.side);
        let roads = (0..m.n()).filter(|&j| m.rd[j] != 0 && m.ter[j] < 3 && (first..=last).contains(&m.row(j)));
        best_by(roads, |&j| -dist(m, i, j)).filter(|&j| dist(m, i, j) <= radius).unwrap_or(i)
    }

    /// The defense holds the objectives and the high ground and keeps its guns in the rear.
    fn defend(&mut self) {
        let m = self.m;
        let (cols, (first, last)) = (m.raw.cols, zone(m, self.side));
        let open = |occ: &[u8], j: usize| occ[j] == 0 && m.ter[j] < 3;
        let top = self.obj(0);
        let objs = self.objs.clone();
        let mut line = self.line().into_iter().enumerate().peekable();

        for &(o, idx) in &objs {
            if o.r >= first
                && let Some((_, u)) = line.next()
            {
                self.put(u, idx);
            }
        }
        // The highest hex two or three away, in front of each major objective.
        for &(o, idx) in objs.iter().filter(|(o, _)| o.vp >= 3) {
            if line.peek().is_none() {
                break;
            }
            let heights = (0..m.n()).filter(|&j| {
                (2..=3).contains(&dist(m, idx, j)) && m.row(j) < o.r && m.row(j) >= first && open(&self.occ, j)
            });
            if let Some(j) = best_by(heights, |&j| m.raw.el[j])
                && let Some((_, u)) = line.next()
            {
                self.put(u, j);
            }
        }
        // The rest spread over the front in bands.
        let rest = line.len() as i32;
        let bands = (rest - (rest > 3) as i32).max(1);
        for band in 0..bands {
            if line.peek().is_none() {
                break;
            }
            let c = round_div(((2 * band + 1) * cols) as i64, (2 * bands) as i64) as i32;
            let front = (first..=first + 5).flat_map(|r| (0.max(c - 4)..=(cols - 1).min(c + 4)).map(move |q| (r * cols + q) as usize));
            let spot = best_by(front.filter(|&j| open(&self.occ, j)), |&j| {
                let cover = if m.ter[j] != 0 { 30 } else { 0 };
                let road = if m.nb[j].iter().any(|&nb| m.rd[nb as usize] != 0) { 90 } else { 0 };
                let crowd = self.at.iter().flatten().filter(|&&p| dist(m, p, j) < 3).count() as i32;
                m.raw.el[j] as i32 + cover + road - 200 * crowd
            });
            if let Some(j) = spot
                && let Some((_, u)) = line.next()
            {
                self.put(u, j);
            }
        }
        for (k, u) in line {
            self.put(u, ix(m, top.q + if k % 2 == 0 { 2 } else { -2 }, top.r + 3));
        }

        let guns = self.by(UnitKind::Art);
        for (i, &u) in guns.iter().enumerate() {
            let q2 = 2 * self.cq + (2 * i as i32 - (guns.len() as i32 - 1)) * 5;
            self.put(u, self.road_near(ix2(m, q2, (last - 1).min(top.r + 8)), 4));
        }
        for (i, u) in self.by(UnitKind::Mor).into_iter().enumerate() {
            self.put(u, ix(m, self.obj(i).q + 1, self.obj(i).r + 2));
        }
        for u in self.by(UnitKind::Hq) {
            self.put(u, self.road_near(ix(m, self.cq, last.min(top.r + 11)), 5));
        }
        let scouts = self.by(UnitKind::Rec);
        for (i, &u) in scouts.iter().enumerate() {
            let c = round_div((2 * i as i64 + 1) * cols as i64, 2 * scouts.len() as i64) as i32;
            let edge = (0.max(c - 6)..=(cols - 1).min(c + 6)).flat_map(|q| (first..=first + 1).map(move |r| (r * cols + q) as usize));
            let high = best_by(edge.filter(|&j| open(&self.occ, j)), |&j| m.raw.el[j]);
            self.put(u, high.unwrap_or(ix(m, c, first)));
        }
        for (i, u) in self.by(UnitKind::Arm).into_iter().enumerate() {
            self.put(u, self.road_near(ix(m, top.q, top.r + 2 + i as i32), 6));
        }
        for (i, u) in self.by(UnitKind::At).into_iter().enumerate() {
            self.put(u, self.road_near(ix(m, self.obj(i).q, self.obj(i).r - 1), 5));
        }
    }

    /// The attack forms up north of the objectives, weighted by their value.
    fn attack(&mut self) {
        let m = self.m;
        let (first, last) = zone(m, self.side);
        let top = self.obj(0);
        let objs = self.objs.clone();
        let mut cnt = vec![0; objs.len()];

        for (i, u) in self.line().into_iter().enumerate() {
            let score = |&j: &usize| objs[j].0.vp * 30 - cnt[j] * 26 - if i % objs.len() == j { 0 } else { 3 };
            let Some(j) = best_by(0..objs.len(), score) else { continue };
            let k = cnt[j];
            cnt[j] += 1;
            let aside = (k + 1) / 2 * 2 * if k % 2 == 1 { 1 } else { -1 };
            self.put(u, ix(m, objs[j].0.q + aside, last - (k > 3) as i32));
        }
        for (i, u) in self.by(UnitKind::Rec).into_iter().enumerate() {
            self.put(u, ix(m, self.obj(i).q + 1, last));
        }
        for (i, u) in self.by(UnitKind::Arm).into_iter().enumerate() {
            self.put(u, self.road_near(ix(m, top.q, last - i as i32), 30));
        }
        for (i, u) in self.by(UnitKind::At).into_iter().enumerate() {
            self.put(u, ix(m, self.cq + i as i32 * 3 - 2, last - 1));
        }
        for (i, u) in self.by(UnitKind::Mor).into_iter().enumerate() {
            self.put(u, ix(m, self.obj(i).q - 1, last - 1));
        }
        let guns = self.by(UnitKind::Art);
        for (i, &u) in guns.iter().enumerate() {
            let q = self.cq + (2 * i as i32 - (guns.len() as i32 - 1)) * 3;
            self.put(u, self.road_near(ix(m, q, first + 1), 5));
        }
        for u in self.by(UnitKind::Hq) {
            self.put(u, self.road_near(ix(m, self.cq, first), 8));
        }
    }
}

/// A hex for each item, or -1 when there was no room.
pub fn auto_deploy(m: &Map, side: Side, items: &[&UnitItem]) -> Vec<i32> {
    let mut objs: Vec<_> = m.raw.objs.iter().zip(m.obj_idx.iter().map(|&i| i as usize)).collect();
    objs.sort_by_key(|(o, _)| -o.vp);
    let weight = |f: fn(&Objective) -> i32| objs.iter().map(|(o, _)| f(o) as i64).sum();
    let cq = round_div(weight(|o| o.q * o.vp), weight(|o| o.vp)) as i32;
    let mut d = Deployment { m, side, items, objs, cq, at: vec![None; items.len()], occ: vec![0; m.n()] };
    match side {
        Side::Attacker => d.attack(),
        Side::Defender => d.defend(),
    }
    d.at.iter().map(|i| i.map_or(-1, |i| i as i32)).collect()
}
