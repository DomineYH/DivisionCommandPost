//! Helpers on units: who and where they are, losses, routs, capturing objectives.

use crate::battle::{Env, Event, Out};
use crate::coef::*;
use crate::fx::{Fx, round_div};
use crate::hex::dist;
use crate::state::{State, Unit, UnitIx};
use crate::types::{Nation, Side, UnitItem, UnitKind};

pub fn nation(env: &Env, s: &State, side: Side) -> &'static Nation {
    &env.data.nations[s.sides[side as usize].nation as usize]
}

pub fn item(env: &Env, s: &State, u: &Unit) -> &'static UnitItem {
    &nation(env, s, u.side).items[u.item as usize]
}

/// The units of a side that are still in the battle, by number.
pub fn own(s: &State, side: Side) -> impl Iterator<Item = (UnitIx, &Unit)> {
    alive(s).filter(move |(_, u)| u.side == side)
}

pub fn alive(s: &State) -> impl Iterator<Item = (UnitIx, &Unit)> {
    s.units.iter().enumerate().filter(|(_, u)| u.alive).map(|(i, u)| (i as UnitIx, u))
}

/// The units of one branch among those of a side.
pub fn branch<'a>(env: &Env, s: &'a State, side: Side, t: UnitKind) -> impl Iterator<Item = (UnitIx, &'a Unit)> {
    let items = nation(env, s, side).items;
    own(s, side).filter(move |(_, u)| items[u.item as usize].t == t)
}

/// The hex of a unit in the battle.
pub fn at(u: &Unit) -> usize {
    u.idx.expect("a living unit stands on a hex") as usize
}

pub fn moving(u: &Unit) -> bool {
    u.next.is_some() || !u.path.is_empty()
}

/// Ends the step under way, if any, where the unit stands.
pub fn clear_step(u: &mut Unit) {
    u.next = None;
    u.step_el = 0;
    u.step_ticks = 0;
    u.step_min = Fx::ONE;
}

pub fn men(item: &UnitItem, str: Fx) -> i32 {
    round_div(str.raw() * item.men as i64, 100 * Fx::ONE.raw()) as i32
}

/// Can hold ground: captures objectives and keeps the battle going.
pub fn maneuver(t: UnitKind) -> bool {
    matches!(t, UnitKind::Inf | UnitKind::Arm | UnitKind::Rec | UnitKind::Eng)
}

pub fn foes_adj(env: &Env, s: &State, u: UnitIx) -> Vec<UnitIx> {
    let (side, here) = (s.units[u as usize].side, at(&s.units[u as usize]));
    own(s, side.foe()).filter(|(_, e)| dist(&env.map, here, at(e)) == 1).map(|(e, _)| e).collect()
}

pub fn capture(env: &Env, s: &mut State, out: &mut Out, u: UnitIx) {
    let unit = &s.units[u as usize];
    let Some(k) = env.map.obj_idx.iter().position(|&i| Some(i) == unit.idx) else { return };
    if s.obj_owner[k] != unit.side && maneuver(item(env, s, unit).t) {
        s.obj_owner[k] = unit.side;
        out.events.push(Event::Capture { obj: k as u8, side: unit.side });
    }
}

/// Takes strength and organization off a unit and returns the men it lost.
pub fn hurt(env: &Env, s: &mut State, u: UnitIx, loss: Fx, org_loss: Fx) -> Fx {
    let it = item(env, s, &s.units[u as usize]);
    let unit = &mut s.units[u as usize];
    let loss = loss.min(unit.str);
    unit.str -= loss;
    unit.org = (unit.org - org_loss).clamp(Fx::ZERO, Fx::from_int(100));
    unit.hit_at = s.t;
    let men = loss.mul_int(it.men as i64).div_int(100);
    unit.lost += men;
    s.sides[unit.side as usize].lost += men;
    men
}

/// A rout: the unit is gone, with half of the men it had left.
pub fn kill(env: &Env, s: &mut State, u: UnitIx) {
    let it = item(env, s, &s.units[u as usize]);
    let unit = &mut s.units[u as usize];
    if !unit.alive {
        return;
    }
    unit.alive = false;
    unit.path.clear();
    unit.order = None;
    unit.mission = None;
    let men = unit.str.mul_int(it.men as i64).div_int(100).div_int(ROUT_BONUS_DIV);
    unit.lost += men;
    s.sides[unit.side as usize].lost += men;
    s.sides[unit.side.foe() as usize].kills += 1;
}
