//! Orders: move, attack, stop, fire, patrol. Each order function returns whether it took effect.

use crate::battle::Env;
use crate::canon::canon_enum;
use crate::coef::*;
use crate::hex::dist;
use crate::path::{path_to, start_of};
use crate::state::{Hex, Mission, Order, Patrol, State, Unit, UnitIx};
use crate::types::{UnitItem, UnitKind};
use crate::units::{at, item, moving};
use crate::vision::hex_observed;
use std::collections::BTreeMap;

canon_enum! {
    /// Why the rules refuse an order.
    pub enum Reject {
        UnknownUnit = 0,
        NotOwn = 1,
        Dead = 2,
        NoPath = 3,
        CannotAttack = 4,
        PatrolUnavailable = 5,
        NotArtillery = 6,
        Moving = 7,
        Emplacing = 8,
        NoAmmo = 9,
        OutOfRange = 10,
        TooClose = 11,
    }
}

/// Takes a new path: guns limber up first.
fn set_path(env: &Env, s: &mut State, u: UnitIx, path: Vec<Hex>) {
    let emp = item(env, s, &s.units[u as usize]).emp;
    let unit = &mut s.units[u as usize];
    unit.path = path;
    unit.mission = None;
    if emp > 0 && unit.emplaced && unit.next.is_none() && !unit.path.is_empty() {
        unit.delay = emp * LIMBER_TICKS_PER_EMP;
    }
}

pub fn order_move(env: &Env, s: &mut State, u: UnitIx, dest: Hex) -> bool {
    if !s.units[u as usize].alive {
        return false;
    }
    let Some(path) = path_to(env, s, u, dest, false) else { return false };
    s.units[u as usize].order = (!path.is_empty()).then_some(Order::Move { dest });
    set_path(env, s, u, path);
    true
}

pub fn can_assault(t: UnitKind) -> bool {
    !matches!(t, UnitKind::Art | UnitKind::Mor | UnitKind::Hq)
}

/// Goes up to the hex before `to`.
pub fn plan_attack(env: &Env, s: &mut State, u: UnitIx, to: Hex) -> bool {
    if dist(&env.map, start_of(&s.units[u as usize]), to as usize) <= 1 {
        s.units[u as usize].path.clear();
        return true;
    }
    let Some(path) = path_to(env, s, u, to, true) else { return false };
    set_path(env, s, u, path);
    true
}

pub fn order_attack(env: &Env, s: &mut State, u: UnitIx, e: UnitIx, toward: Hex, ai: bool) -> bool {
    let unit = &s.units[u as usize];
    if !unit.alive || !can_assault(item(env, s, unit).t) || unit.side == s.units[e as usize].side {
        return false;
    }
    let planned = plan_attack(env, s, u, toward);
    s.units[u as usize].order = planned.then_some(Order::Attack { tid: e, since: s.t, on: false, toward, ai });
    planned
}

/// An attack that lost its target becomes a move to where the target was last known.
pub fn lose_target(env: &Env, s: &mut State, u: UnitIx, toward: Hex) {
    let unit = &mut s.units[u as usize];
    unit.order = None;
    unit.path.clear();
    order_move(env, s, u, toward);
}

pub fn order_stop(unit: &mut Unit) {
    unit.path.clear();
    unit.order = None;
    unit.delay = 0;
    unit.mission.take_if(|m| !m.started);
}

pub fn fire_check(env: &Env, s: &State, unit: &Unit, i: Hex) -> Option<Reject> {
    let it = item(env, s, unit);
    if it.rng == 0 {
        return Some(Reject::NotArtillery);
    }
    if moving(unit) {
        return Some(Reject::Moving);
    }
    if !unit.emplaced {
        return Some(Reject::Emplacing);
    }
    if unit.ammo < FIRE_MIN_AMMO {
        return Some(Reject::NoAmmo);
    }
    // A unit that was never deployed has no hex to fire from.
    let Some(from) = unit.idx else { return Some(Reject::Dead) };
    let d = dist(&env.map, from as usize, i as usize);
    if d > it.rng {
        return Some(Reject::OutOfRange);
    }
    (d < FIRE_MIN_DIST).then_some(Reject::TooClose)
}

/// `fpf` is final protective fire.
pub fn order_fire(env: &Env, s: &mut State, u: UnitIx, i: Hex, fpf: bool) -> bool {
    let unit = &s.units[u as usize];
    if fire_check(env, s, unit, i).is_some() {
        return false;
    }
    let obs = hex_observed(s, unit.side, i);
    let (delay, left) = match (fpf, obs) {
        (true, _) => (FIRE_DELAY_FPF, FIRE_ROUNDS_FPF),
        (false, true) => (FIRE_DELAY_SEEN, FIRE_ROUNDS),
        (false, false) => (FIRE_DELAY_BLIND, FIRE_ROUNDS),
    };
    let mission = Mission { idx: i, delay, left, started: false, fpf, men: Default::default(), obs, hit: BTreeMap::new() };
    s.units[u as usize].mission = Some(mission);
    true
}

/// 0 for a unit that sends no patrols.
pub fn patrol_range(it: &UnitItem) -> i32 {
    match it.t {
        UnitKind::Rec => PATROL_RANGE_REC,
        UnitKind::Inf => PATROL_RANGE_INF,
        _ => 0,
    }
}

pub fn can_patrol(env: &Env, s: &State, unit: &Unit, i: Hex) -> bool {
    unit.alive && unit.patrol.is_none() && (1..=patrol_range(item(env, s, unit))).contains(&dist(&env.map, at(unit), i as usize))
}

pub fn order_patrol(env: &Env, s: &mut State, u: UnitIx, i: Hex) -> bool {
    let unit = &s.units[u as usize];
    if !can_patrol(env, s, unit, i) {
        return false;
    }
    let from = at(unit);
    let eta = s.t + dist(&env.map, from, i as usize) * PATROL_MIN_PER_HEX * TICKS_PER_MIN;
    s.units[u as usize].patrol = Some(Patrol { idx: i, from: from as Hex, t0: s.t, eta });
    true
}
