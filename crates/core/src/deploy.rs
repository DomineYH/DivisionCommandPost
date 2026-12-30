//! Before the battle: the built-in AI's picks, rosters, deployment zones, automatic deployment.
//! Reads no enemy, no vision and no random numbers.

use crate::canon::canon_struct;
use crate::coef::*;
use crate::fx::round_div;
use crate::hex::{Map, dist, ix, ix2};
use crate::state::Hex;
use crate::types::{Mobility, Nation, Objective, Side, Terrain, UnitItem, UnitKind};

/// The credits of the attacker, in percent of those of the match.
const ATK_CREDIT_PCT: i32 = 130;

/// What a side has to spend in a match of `base` credits.
pub fn credits(n: &Nation, side: Side, base: i32) -> i32 {
    let pct = if side == Side::Attacker { ATK_CREDIT_PCT } else { n.def_credit_pct };
    round_div(base as i64 * pct as i64, 100) as i32
}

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
        Side::Attacker => (0, ZONE_ATK_LAST),
        Side::Defender => (ZONE_DEF_FIRST, m.raw.rows - 1),
    }
}

pub fn passable(m: &Map, t: &UnitItem, i: Hex) -> bool {
    let (road, foot) = (m.rd[i as usize] != 0, t.mv == Mobility::Foot);
    match m.ter[i as usize] {
        Terrain::Sea => false,
        Terrain::Mountain | Terrain::River => road || foot,
        Terrain::Plain | Terrain::Hill => true,
    }
}

/// `occ` is nonzero where a unit already stands.
pub fn can_place(m: &Map, side: Side, t: &UnitItem, i: Hex, occ: &[u8]) -> bool {
    let (first, last) = zone(m, side);
    (first..=last).contains(&m.row(i)) && occ[i as usize] == 0 && m.ter[i as usize].is_land() && passable(m, t, i)
}

/// The best of `items` by `score`; the first one wins a tie.
pub(crate) fn best_by<T, S: Ord>(items: impl Iterator<Item = T>, score: impl Fn(&T) -> S) -> Option<T> {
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
    objs: Vec<(&'static Objective, Hex)>,
    /// Column of the objectives' center of value.
    cq: i32,
    at: Vec<Option<Hex>>,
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
    fn put(&mut self, u: usize, i: Hex) {
        let (m, t) = (self.m, self.items[u]);
        let dist2 = |j: &Hex| {
            let rough = m.ter[*j as usize] == Terrain::Mountain && t.t != UnitKind::Inf && t.t != UnitKind::Rec;
            2 * dist(m, i, *j) + rough as i32
        };
        let free = m.hexes().filter(|&j| can_place(m, self.side, t, j, &self.occ));
        if let Some(j) = best_by(free, |j| -dist2(j)) {
            self.at[u] = Some(j);
            self.occ[j as usize] = 1;
        }
    }

    /// The road hex of the zone nearest to `i` if it is within `radius`, else `i`.
    fn road_near(&self, i: Hex, radius: i32) -> Hex {
        let m = self.m;
        let (first, last) = zone(m, self.side);
        let roads = m.hexes().filter(|&j| m.rd[j as usize] != 0 && m.ter[j as usize].is_land() && (first..=last).contains(&m.row(j)));
        best_by(roads, |&j| -dist(m, i, j)).filter(|&j| dist(m, i, j) <= radius).unwrap_or(i)
    }

    /// The defense holds the objectives and the high ground and keeps its guns in the rear.
    fn defend(&mut self) {
        let m = self.m;
        let (cols, (first, last)) = (m.raw.cols, zone(m, self.side));
        let open = |occ: &[u8], j: Hex| occ[j as usize] == 0 && m.ter[j as usize].is_land();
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
        for &(o, idx) in objs.iter().filter(|(o, _)| o.vp >= HEIGHT_VP) {
            if line.peek().is_none() {
                break;
            }
            let heights = m.hexes().filter(|&j| {
                (HEIGHT_NEAR..=HEIGHT_FAR).contains(&dist(m, idx, j)) && m.row(j) < o.r && m.row(j) >= first && open(&self.occ, j)
            });
            if let Some(j) = best_by(heights, |&j| m.raw.el[j as usize])
                && let Some((_, u)) = line.next()
            {
                self.put(u, j);
            }
        }
        // The rest spread over the front in bands.
        let rest = line.len() as i32;
        let bands = (rest - (rest > BAND_SPARE) as i32).max(1);
        for band in 0..bands {
            if line.peek().is_none() {
                break;
            }
            let c = round_div(((2 * band + 1) * cols) as i64, (2 * bands) as i64) as i32;
            let front = (first..=first + BAND_ROWS)
                .flat_map(|r| (0.max(c - BAND_COLS)..=(cols - 1).min(c + BAND_COLS)).map(move |q| (r * cols + q) as Hex));
            let spot = best_by(front.filter(|&j| open(&self.occ, j)), |&j| {
                let cover = if m.ter[j as usize] != Terrain::Plain { FRONT_COVER } else { 0 };
                let road = if m.nb[j as usize].iter().any(|&nb| m.rd[nb as usize] != 0) { FRONT_ROAD } else { 0 };
                let crowd = self.at.iter().flatten().filter(|&&p| dist(m, p, j) < CROWD_DIST).count() as i32;
                m.raw.el[j as usize] as i32 + cover + road - FRONT_CROWD * crowd
            });
            if let Some(j) = spot
                && let Some((_, u)) = line.next()
            {
                self.put(u, j);
            }
        }
        for (k, u) in line {
            self.put(u, ix(m, top.q + if k % 2 == 0 { DEF_SPARE_Q } else { -DEF_SPARE_Q }, top.r + DEF_SPARE_R));
        }

        let guns = self.by(UnitKind::Art);
        for (i, &u) in guns.iter().enumerate() {
            let q2 = 2 * self.cq + (2 * i as i32 - (guns.len() as i32 - 1)) * DEF_ART_GAP;
            self.put(u, self.road_near(ix2(m, q2, (last - 1).min(top.r + DEF_ART_R)), DEF_ART_ROAD));
        }
        for (i, u) in self.by(UnitKind::Mor).into_iter().enumerate() {
            self.put(u, ix(m, self.obj(i).q + DEF_MOR_Q, self.obj(i).r + DEF_MOR_R));
        }
        for u in self.by(UnitKind::Hq) {
            self.put(u, self.road_near(ix(m, self.cq, last.min(top.r + DEF_HQ_R)), DEF_HQ_ROAD));
        }
        let scouts = self.by(UnitKind::Rec);
        for (i, &u) in scouts.iter().enumerate() {
            let c = round_div((2 * i as i64 + 1) * cols as i64, 2 * scouts.len() as i64) as i32;
            let edge = (0.max(c - DEF_REC_COLS)..=(cols - 1).min(c + DEF_REC_COLS))
                .flat_map(|q| (first..=first + DEF_REC_ROWS).map(move |r| (r * cols + q) as Hex));
            let high = best_by(edge.filter(|&j| open(&self.occ, j)), |&j| m.raw.el[j as usize]);
            self.put(u, high.unwrap_or(ix(m, c, first)));
        }
        for (i, u) in self.by(UnitKind::Arm).into_iter().enumerate() {
            self.put(u, self.road_near(ix(m, top.q, top.r + DEF_ARM_R + i as i32), DEF_ARM_ROAD));
        }
        for (i, u) in self.by(UnitKind::At).into_iter().enumerate() {
            self.put(u, self.road_near(ix(m, self.obj(i).q, self.obj(i).r + DEF_AT_R), DEF_AT_ROAD));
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
            let score = |&j: &usize| objs[j].0.vp * ATK_VP - cnt[j] * ATK_CNT - if i % objs.len() == j { 0 } else { ATK_TURN };
            let Some(j) = best_by(0..objs.len(), score) else { continue };
            let k = cnt[j];
            cnt[j] += 1;
            let aside = (k + 1) / 2 * ATK_GAP * if k % 2 == 1 { 1 } else { -1 };
            self.put(u, ix(m, objs[j].0.q + aside, last - (k >= ATK_FIRST_ROW) as i32));
        }
        for (i, u) in self.by(UnitKind::Rec).into_iter().enumerate() {
            self.put(u, ix(m, self.obj(i).q + ATK_REC_Q, last));
        }
        for (i, u) in self.by(UnitKind::Arm).into_iter().enumerate() {
            self.put(u, self.road_near(ix(m, top.q, last - i as i32), ATK_ARM_ROAD));
        }
        for (i, u) in self.by(UnitKind::At).into_iter().enumerate() {
            self.put(u, ix(m, self.cq + i as i32 * ATK_AT_GAP + ATK_AT_Q, last - 1));
        }
        for (i, u) in self.by(UnitKind::Mor).into_iter().enumerate() {
            self.put(u, ix(m, self.obj(i).q + ATK_MOR_Q, last - 1));
        }
        let guns = self.by(UnitKind::Art);
        for (i, &u) in guns.iter().enumerate() {
            let q = self.cq + (2 * i as i32 - (guns.len() as i32 - 1)) * ATK_ART_GAP / 2;
            self.put(u, self.road_near(ix(m, q, first + 1), ATK_ART_ROAD));
        }
        for u in self.by(UnitKind::Hq) {
            self.put(u, self.road_near(ix(m, self.cq, first), ATK_HQ_ROAD));
        }
    }
}

/// A hex for each item, or -1 when there was no room.
pub fn auto_deploy(m: &Map, side: Side, items: &[&UnitItem]) -> Vec<i32> {
    let mut objs: Vec<_> = m.raw.objs.iter().zip(m.obj_idx.iter().copied()).collect();
    objs.sort_by_key(|(o, _)| -o.vp);
    let weight = |f: fn(&Objective) -> i32| objs.iter().map(|(o, _)| f(o) as i64).sum();
    let cq = round_div(weight(|o| o.q * o.vp), weight(|o| o.vp)) as i32;
    let mut d = Deployment { m, side, items, objs, cq, at: vec![None; items.len()], occ: vec![0; m.n()] };
    match side {
        Side::Attacker => d.attack(),
        Side::Defender => d.defend(),
    }
    d.at.iter().map(|i| i.map_or(-1, i32::from)).collect()
}
