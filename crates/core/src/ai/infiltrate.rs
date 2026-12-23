//! Infiltration: under a doctrine of the high grade the first battalion of an attacking infantry regiment fights at the
//! front, and the others go past the enemy to the objectives in the rear.

use super::doctrine::Grade;
use super::*;
use crate::path::{path_around, start_of};

/// By the order of the units, not of those still alive: the others do not take the place of a first battalion that is lost.
pub fn infiltrates(env: &Env, s: &State, u: UnitIx) -> bool {
    let unit = &s.units[u as usize];
    unit.side == Side::Attacker
        && env.data.doctrine[nation(env, s, unit.side).key as usize].infiltration == Some(Grade::High)
        && item(env, s, unit).t == UnitKind::Inf
        && s.units[..u as usize].iter().any(|x| x.side == unit.side && x.grp == unit.grp)
}

/// Goes to `to`, or up to it if the ledger has a contact there. The way of the unit stands unless a contact touches it.
/// False if there is no way around.
pub fn go_around(env: &Env, s: &mut State, out: &mut Out, u: UnitIx, to: Hex) -> bool {
    let m = &env.map;
    let unit = &s.units[u as usize];
    let known: Vec<Hex> = contacts(s, unit.side).map(|(_, c)| c.idx).collect();
    let held = known.contains(&to);
    let under_way = matches!(unit.order, Some(Order::Move { dest }) if dest == to || held && dist(m, dest, to) == 1);
    let touched = |i: Hex| known.iter().any(|&c| c != to && dist(m, i, c) <= 1);
    if under_way && !unit.path.iter().any(|&i| touched(i)) {
        return true;
    }
    let Some(path) = path_around(env, s, u, to, held) else { return false };
    if path == unit.path {
        return true;
    }
    // An empty path ends the march with the step under way.
    let dest = path.last().copied().unwrap_or(start_of(unit));
    let unit = &mut s.units[u as usize];
    unit.order = (!path.is_empty()).then_some(Order::Move { dest });
    unit.path = path;
    note(s, out, u, AiReason::Infiltrate, AiAct::Move(dest));
    true
}
