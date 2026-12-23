//! The built-in AI: every half hour it assigns objectives, every ten minutes each unit decides. It knows its own units,
//! the ledger of contacts and the ghosts. It never reads the enemy's units.

mod doctrine;
mod infiltrate;
mod think;

use crate::battle::{AiAct, AiOrder, AiReason, Env, Out};
use crate::coef::*;
use crate::combat::Defender;
use crate::deploy::{best_by, passable};
use crate::fx::Fx;
use crate::hex::{Map, dist, ix};
use crate::orders::{order_attack, order_move};
use crate::state::{Commander, Hex, Order, State, UnitIx};
use crate::types::{Mobility, SIDES, Side, UnitKind};
use crate::units::{at, item, moving, nation, own};
use crate::vision::contacts;
use std::cmp::Reverse;

pub use doctrine::Doctrine;
pub use think::think;

pub fn tick(env: &Env, s: &mut State, out: &mut Out) {
    for side in SIDES {
        if s.sides[side as usize].commander != Commander::Builtin {
            continue;
        }
        if s.minute % AI_ASSIGN_MIN == 0 {
            assign(env, s, side);
        }
        // Units take turns by their number, which starts at 1.
        let turn = |u: UnitIx| (s.minute + u as i32 + 1) % AI_THINK_MIN == 0;
        let deciding: Vec<UnitIx> = own(s, side).filter(|(u, x)| !x.manual && turn(*u)).map(|(u, _)| u).collect();
        for u in deciding {
            think(env, s, out, u);
        }
    }
}

/// Gives every maneuver unit the hex it is to hold or take.
pub fn assign(env: &Env, s: &mut State, side: Side) {
    let m = &env.map;
    let mut sent = vec![0; m.obj_idx.len()];
    let mut targets = vec![None; s.units.len()];
    for (u, unit) in own(s, side) {
        let it = item(env, s, unit);
        if unit.manual || !matches!(it.t, UnitKind::Inf | UnitKind::Arm | UnitKind::Eng) {
            continue;
        }
        let here = at(unit);
        let on_own = (0..sent.len()).any(|k| m.obj_idx[k] == here && s.obj_owner[k] == side);
        if on_own && !moving(unit) {
            targets[u as usize] = unit.idx;
            continue;
        }
        let reachable = |k: usize| it.mv == Mobility::Foot || passable(m, it, m.obj_idx[k]);
        let open = (0..sent.len()).filter(|&k| s.obj_owner[k] != side && reachable(k));
        // The attacker comes from row 0, so the row of an objective is how deep it lies.
        let deep = infiltrate::infiltrates(env, s, u);
        let worth = |&k: &usize| {
            let way = if deep { m.row(m.obj_idx[k]) } else { -dist(m, here, m.obj_idx[k]) };
            m.raw.objs[k].vp * ASSIGN_VP + way * ASSIGN_DIST - sent[k] * ASSIGN_CNT
        };
        targets[u as usize] = if let Some(k) = best_by(open, worth) {
            sent[k] += 1;
            Some(m.obj_idx[k])
        } else if side == Side::Defender {
            unit.post.or(unit.idx)
        } else {
            nearest(m, here, contacts(s, side).map(|(_, c)| c.idx)).map(|(i, _)| i)
        };
    }
    s.ai_tgt[side as usize] = targets;
}

fn note(s: &State, out: &mut Out, unit: UnitIx, reason: AiReason, act: AiAct) {
    out.ai.push(AiOrder { minute: s.minute, unit, reason, act });
}

/// The first of the nearest hexes, and its distance.
fn nearest(m: &Map, from: Hex, hexes: impl Iterator<Item = Hex>) -> Option<(Hex, i32)> {
    let away = hexes.map(|i| (i, dist(m, from, i)));
    best_by(away, |&(_, d)| Reverse(d))
}

/// The hex nearest to `i` where the unit can stand and no other unit of its side does.
fn free_near(env: &Env, s: &State, u: UnitIx, i: Hex) -> Option<Hex> {
    let (m, unit) = (&env.map, &s.units[u as usize]);
    let it = item(env, s, unit);
    let taken = |j: Hex| own(s, unit.side).any(|(o, x)| o != u && !moving(x) && at(x) == j);
    let free = |&j: &Hex| dist(m, i, j) <= FREE_NEAR && m.ter[j as usize].is_land() && passable(m, it, j) && !taken(j);
    nearest(m, i, m.hexes().filter(free)).map(|(j, _)| j)
}

/// An identified contact as the AI pictures it (O1): the first item of its branch in the enemy's nation, at about its
/// strength, with full organization, and dug in to level 2 or not at all.
fn seen_as(env: &Env, s: &State, side: Side, e: UnitIx) -> Option<Defender> {
    let c = s.mem[side as usize].get(&e)?;
    let x = c.ident.as_ref()?;
    let item = nation(env, s, side.foe()).items.iter().find(|it| it.t == x.br)?;
    let str = Fx::ratio(x.ap as i64 * 100, item.men as i64).min(Fx::from_int(100));
    Some(Defender { item, idx: c.idx, str, org: SEEN_ORG, ent: if x.en { SEEN_ENT } else { 0 } })
}

fn move_to(env: &Env, s: &mut State, out: &mut Out, u: UnitIx, reason: AiReason, to: Hex) {
    if order_move(env, s, u, to) {
        note(s, out, u, reason, AiAct::Move(to));
    }
}

/// Attacks the contact `e` where the ledger has it.
fn attack(env: &Env, s: &mut State, out: &mut Out, u: UnitIx, reason: AiReason, e: UnitIx) {
    let side = s.units[u as usize].side;
    let Some(toward) = s.mem[side as usize].get(&e).map(|c| c.idx) else { return };
    if order_attack(env, s, u, e, toward, true) {
        note(s, out, u, reason, AiAct::Attack(e));
    }
}

/// Goes to a hex, attacking if the ledger has a contact there. An order to that effect stands.
fn go_to(env: &Env, s: &mut State, out: &mut Out, u: UnitIx, reason: AiReason, to: Hex) {
    let unit = &s.units[u as usize];
    let contact = contacts(s, unit.side).find(|(_, c)| c.idx == to).map(|(e, _)| e);
    match (contact, &unit.order) {
        (Some(e), Some(Order::Attack { tid, .. })) if *tid == e => {}
        (Some(e), _) => attack(env, s, out, u, reason, e),
        (None, Some(Order::Move { dest })) if *dest == to => {}
        (None, _) => move_to(env, s, out, u, reason, to),
    }
}

/// Moves a number of rows toward the unit's own edge of the map.
fn fall_back(env: &Env, s: &mut State, out: &mut Out, u: UnitIx, reason: AiReason, rows: i32) {
    let m = &env.map;
    let unit = &s.units[u as usize];
    let here = at(unit);
    let back = if unit.side == Side::Attacker { -rows } else { rows };
    if let Some(to) = free_near(env, s, u, ix(m, m.col(here), m.row(here) + back)) {
        move_to(env, s, out, u, reason, to);
    }
}
