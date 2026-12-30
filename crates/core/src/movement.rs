//! Marching, one tick at a time.

use crate::battle::{Env, Out};
use crate::coef::*;
use crate::path::hex_minutes;
use crate::state::{Hex, Order, State, UnitIx};
use crate::types::Side;
use crate::units::{at, capture, clear_step, foes_adj, item, kill, moving, own};
use crate::vision::spot_now;

pub fn move_units(env: &Env, s: &mut State, out: &mut Out) {
    for u in 0..s.units.len() {
        let unit = &mut s.units[u];
        if !unit.alive || !moving(unit) {
            continue;
        }
        if unit.delay > 0 {
            unit.delay -= 1;
            continue;
        }
        if unit.next.is_none() && !begin_step(env, s, u as UnitIx) {
            continue;
        }
        let unit = &mut s.units[u];
        unit.step_el += 1;
        if unit.step_el >= unit.step_ticks {
            arrive(env, s, out, u as UnitIx);
        }
    }
}

/// Nobody enters a hex where an enemy stands, neither when a step begins nor when it ends.
fn held(s: &State, side: Side, to: Hex) -> bool {
    own(s, side.foe()).any(|(_, e)| at(e) == to)
}

/// Sets out for the first hex of the path, or ends the march there.
fn begin_step(env: &Env, s: &mut State, u: UnitIx) -> bool {
    let unit = &s.units[u as usize];
    let (side, to) = (unit.side, unit.path[0]);
    if held(s, side, to) {
        let unit = &mut s.units[u as usize];
        unit.path.clear();
        unit.order.take_if(|o| matches!(o, Order::Move { .. }));
        return false;
    }
    let Some(cost) = hex_minutes(env, s, unit, at(unit), to) else {
        let unit = &mut s.units[u as usize];
        unit.path.clear();
        unit.order = None;
        return false;
    };
    let mult = if foes_adj(env, s, u).is_empty() { 1 } else { CONTACT_MULT };
    let gun = item(env, s, unit).emp > 0;
    let unit = &mut s.units[u as usize];
    unit.next = Some(to);
    unit.step_el = 0;
    unit.step_ticks = cost.ticks(mult);
    unit.step_min = cost.minutes(mult);
    unit.path.remove(0);
    unit.ent = 0;
    if gun {
        unit.emplaced = false;
    }
    true
}

/// Ends the step: in the next hex, or where the unit stands if an enemy got there first.
fn arrive(env: &Env, s: &mut State, out: &mut Out, u: UnitIx) {
    let unit = &s.units[u as usize];
    let (side, to) = (unit.side, unit.next);
    let shut = to.is_some_and(|to| held(s, side, to));
    let unit = &mut s.units[u as usize];
    clear_step(unit);
    if shut {
        unit.path.clear();
    } else {
        unit.idx = to;
        capture(env, s, out, u);
    }
    let mut fresh = false;
    for e in foes_adj(env, s, u) {
        fresh |= s.seen[side as usize][e as usize] == 0;
        spot_now(env, s, side, e);
        spot_now(env, s, side.foe(), u);
    }
    let unit = &mut s.units[u as usize];
    if fresh && !matches!(unit.order, Some(Order::Attack { .. })) {
        unit.path.clear();
        unit.order = None;
    }
    if unit.path.is_empty() {
        unit.order.take_if(|o| matches!(o, Order::Move { .. }));
    }
    if unit.str <= BREAK_STR {
        kill(env, s, u);
    }
}
