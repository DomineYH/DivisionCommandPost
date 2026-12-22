//! Observation: what each side sees, its ledger of contacts, and the ghosts of lost ones. Decisions of a side read the
//! ledger, never the enemy's units.

use crate::battle::Env;
use crate::coef::*;
use crate::fx::{Fx, round_div};
use crate::hex::{dist, los};
use crate::state::{Ghost, Hex, Ident, Mem, State, Unit, UnitIx};
use crate::types::{Mobility, SIDES, Side, Terrain, UnitKind};
use crate::units::{at, item, men, moving, nation, own};

/// Spotting range of a unit in the present light and weather, in hexes.
pub fn base_range(env: &Env, s: &State, o: &Unit) -> i32 {
    let night = if s.night { SPOT_NIGHT } else { Fx::ONE };
    let range = Fx::from_int(item(env, s, o).spot) * night * env.data.wx[s.wx.k as usize].spot;
    SPOT_MIN.max(range.round() as i32)
}

fn conceal(env: &Env, s: &State, e: &Unit) -> i32 {
    let (m, i) = (&env.map, at(e) as usize);
    let dug_in = e.ent >= CONCEAL_ENT && !moving(e);
    (m.ter[i] == Terrain::Mountain) as i32 + (m.town[i] != 0) as i32 + nation(env, s, e.side).stealth + dug_in as i32
}

fn expose(env: &Env, s: &State, e: &Unit) -> i32 {
    let mv = moving(e);
    let fired = if s.t - e.fired_at <= EXPOSE_FIRED_MIN * TICKS_PER_MIN { EXPOSE_FIRED } else { 0 };
    fired + (mv && env.map.ter[at(e) as usize] == Terrain::Plain) as i32 + (mv && item(env, s, e).mv != Mobility::Foot) as i32
}

/// Hexes of range gained by looking down from `from` to `to`.
fn height(env: &Env, from: Hex, to: Hex) -> i32 {
    let el = env.map.raw.el;
    (el[from as usize] as i32 - el[to as usize] as i32).div_euclid(HEIGHT_STEP_M).clamp(0, HEIGHT_MAX)
}

/// Observes anew for both sides: visible hexes, contacts and ghosts.
pub fn update(env: &Env, s: &mut State) {
    for side in SIDES {
        let k = side as usize;
        let vis = visible(env, s, side);
        let mut seen = vec![0; s.units.len()];
        let mut mem = std::mem::take(&mut s.mem[k]);
        for (n, e) in own(s, side.foe()) {
            let mut lv = level(env, s, side, e);
            if lv > 0 {
                // Identification lasts while the contact is tracked in one hex.
                if let Some(c) = mem.get(&n)
                    && Some(c.idx) == e.idx
                    && c.ident.is_some()
                {
                    lv = 2;
                }
                seen[n as usize] = lv;
                mem.set(n, snap(env, s, e, lv));
            }
        }
        let ghosts = &mut s.ghosts[k];
        mem.retain(|(n, c)| {
            let tracked = seen[*n as usize] > 0;
            if !tracked {
                ghosts.push(Ghost { idx: c.idx, t: c.t });
            }
            tracked
        });
        ghosts.retain(|x| s.t - x.t <= GHOST_MIN * TICKS_PER_MIN && !vis[x.idx as usize]);
        s.vis[k] = vis;
        s.seen[k] = seen;
        s.mem[k] = mem;
    }
}

fn visible(env: &Env, s: &State, side: Side) -> Vec<bool> {
    let m = &env.map;
    let mut vis = vec![false; m.n()];
    for (_, o) in own(s, side) {
        let here = at(o);
        let (q, r) = (m.col(here), m.row(here));
        let range = base_range(env, s, o);
        let reach = range + HEIGHT_MAX;
        for r in (r - reach).max(0)..=(r + reach).min(m.raw.rows - 1) {
            for q in (q - reach).max(0)..=(q + reach).min(m.raw.cols - 1) {
                let j = (r * m.raw.cols + q) as Hex;
                if vis[j as usize] {
                    continue;
                }
                let d = dist(m, here, j);
                vis[j as usize] = d <= 1 || d <= range + height(env, here, j) && los(m, here, j);
            }
        }
    }
    vis
}

/// How well `side` observes the enemy unit `e` at this moment: 0 not, 1 as a contact, 2 identified.
fn level(env: &Env, s: &State, side: Side, e: &Unit) -> u8 {
    let mut lv = if e.id_until >= s.t {
        2
    } else if e.reveal_until >= s.t {
        1
    } else {
        0
    };
    let there = at(e);
    for (_, o) in own(s, side) {
        if lv == 2 {
            break;
        }
        let d = dist(&env.map, at(o), there);
        if d <= 1 {
            return 2;
        }
        let range = base_range(env, s, o) + height(env, at(o), there) - conceal(env, s, e) + expose(env, s, e);
        if d <= range && los(&env.map, at(o), there) {
            let clear = item(env, s, o).t == UnitKind::Rec || d <= (range + 1).div_euclid(2);
            lv = lv.max(if clear { 2 } else { 1 });
        }
    }
    lv
}

/// The ledger entry for what is observed now.
fn snap(env: &Env, s: &State, e: &Unit, lv: u8) -> Mem {
    let it = item(env, s, e);
    let ident = (lv == 2).then(|| Ident {
        br: it.t,
        ap: AP_MIN.max(round_div(men(it, e.str) as i64, AP_STEP as i64) as i32 * AP_STEP),
        en: e.ent >= CONCEAL_ENT,
        mv: moving(e),
    });
    Mem { idx: at(e), t: s.t, ident }
}

/// `side` runs into the enemy unit `e`: it is identified at once and stays so for a few minutes.
pub fn spot_now(env: &Env, s: &mut State, side: Side, e: UnitIx) {
    let k = side as usize;
    if s.seen[k][e as usize] == 0 {
        s.seen[k][e as usize] = 2;
        let entry = snap(env, s, &s.units[e as usize], 2);
        s.mem[k].set(e, entry);
    }
    let until = s.t + CONTACT_ID_MIN * TICKS_PER_MIN;
    let unit = &mut s.units[e as usize];
    unit.id_until = unit.id_until.max(until);
}

/// The contacts that a side observes now, by unit number.
pub fn contacts(s: &State, side: Side) -> impl Iterator<Item = (UnitIx, &Mem)> {
    (0..s.units.len() as UnitIx).filter_map(move |e| s.mem[side as usize].get(&e).map(|c| (e, c)))
}

pub fn hex_observed(s: &State, side: Side, i: Hex) -> bool {
    s.vis[side as usize][i as usize] || s.mem[side as usize].iter().any(|(_, c)| c.idx == i)
}
