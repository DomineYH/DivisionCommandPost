//! Marching, one tick at a time.

use crate::battle::{Env, Event, Out};
use crate::coef::*;
use crate::fx::Fx;
use crate::path::hex_minutes;
use crate::state::{Order, State, UnitIx};
use crate::units::{alive, at, capture, foes_adj, hurt, item, kill, moving};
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
        if unit.next.is_none() && !begin_step(env, s, out, u as UnitIx) {
            continue;
        }
        let unit = &mut s.units[u];
        unit.step_el += 1;
        if unit.step_el >= unit.step_ticks {
            arrive(env, s, out, u as UnitIx);
        }
    }
}

/// Sets out for the first hex of the path, or ends the march there.
fn begin_step(env: &Env, s: &mut State, out: &mut Out, u: UnitIx) -> bool {
    let unit = &s.units[u as usize];
    let (side, to) = (unit.side, unit.path[0]);
    let blocker = alive(s).find(|(_, e)| e.side != side && e.idx == Some(to)).map(|(e, _)| e);
    if let Some(e) = blocker {
        if s.seen[side as usize][e as usize] == 0 {
            out.events.push(Event::Ambush { unit: u, target: e, idx: to });
            let loss = AMBUSH_LOSS + s.rng.unit().mul_int(AMBUSH_LOSS_SPREAD);
            hurt(env, s, u, loss, AMBUSH_ORG);
            s.units[e as usize].id_until = s.t + AMBUSH_ID_MIN * TICKS_PER_MIN;
            spot_now(env, s, side, e);
            spot_now(env, s, side.foe(), u);
        }
        let unit = &mut s.units[u as usize];
        unit.path.clear();
        unit.order.take_if(|o| matches!(o, Order::Move { .. }));
        return false;
    }
    let Some(cost) = hex_minutes(env, s, unit, at(unit), to as usize) else {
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

fn arrive(env: &Env, s: &mut State, out: &mut Out, u: UnitIx) {
    let unit = &mut s.units[u as usize];
    unit.idx = unit.next.take();
    unit.step_el = 0;
    unit.step_ticks = 0;
    unit.step_min = Fx::ONE;
    let side = unit.side;
    capture(env, s, out, u);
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
