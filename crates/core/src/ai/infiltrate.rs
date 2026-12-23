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
    let there = |i: Hex| i == to || held && dist(m, i, to) == 1;
    let touched = |i: Hex| known.iter().any(|&c| c != to && dist(m, i, c) <= 1);
    let start = start_of(unit);
    // Arrival comes first: the old way may go on along the enemy.
    let path = if there(start) {
        Vec::new()
    } else if unit.path.last().is_some_and(|&i| there(i)) && !unit.path.iter().any(|&i| touched(i)) {
        return true;
    } else if let Some(path) = path_around(env, s, u, to, held) {
        path
    } else {
        return false;
    };
    let dest = path.last().copied();
    let unit = &mut s.units[u as usize];
    unit.order = dest.map(|dest| Order::Move { dest });
    if path != unit.path {
        unit.path = path;
        note(s, out, u, AiReason::Infiltrate, AiAct::Move(dest.unwrap_or(start)));
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::battle::Battle;
    use crate::data::SHIPPED;
    use crate::probe::Matchup;
    use crate::types::{MapId, NationId};

    /// Asks every infiltrating unit whose turn it was once more: how many go around, and the first whose march does not end
    /// on its objective or, if the ledger has a contact there, beside it.
    fn ask_again(b: &mut Battle) -> (usize, Option<String>) {
        let (env, s) = (&b.env, &mut b.s);
        let (mut asked, mut astray) = (0, None);
        for u in 0..s.units.len() as UnitIx {
            let unit = s.units[u as usize].clone();
            let turn = (s.minute + u as i32 + 1) % AI_THINK_MIN == 0;
            if !turn || !unit.alive || !infiltrates(env, s, u) || matches!(unit.order, Some(Order::Attack { .. })) {
                continue;
            }
            let Some(to) = s.ai_tgt[unit.side as usize][u as usize].filter(|&to| to != at(&unit)) else { continue };
            if go_around(env, s, &mut Out::default(), u, to) {
                asked += 1;
                let held = contacts(s, unit.side).any(|(_, c)| c.idx == to);
                let there = |i: Hex| i == to || held && dist(&env.map, i, to) == 1;
                let after = &s.units[u as usize];
                let still = after.path.is_empty() && after.order.is_none();
                if !there(*after.path.last().unwrap_or(&start_of(after))) || there(start_of(after)) && !still {
                    let (path, order) = (&after.path, &after.order);
                    astray = astray.or(Some(format!("{} u{} to {to} held {held}: {:?} {path:?} {order:?}", s.minute, u + 1, start_of(after))));
                }
            }
            s.units[u as usize] = unit;
        }
        (asked, astray)
    }

    #[test]
    fn a_march_past_the_enemy_ends_on_the_objective_or_beside_the_enemy_on_it() {
        for attacker in [NationId::Kpa, NationId::Pva, NationId::Ija] {
            let nations = [attacker, NationId::Kpa];
            let matchup = Matchup { map: MapId::Baek, nations, seed: 0, commanders: [Commander::Builtin; 2] };
            let mut b = Battle::new(SHIPPED, &matchup.auto(SHIPPED, 100)).unwrap();
            let mut decisions = 0;
            for _ in 0..480 {
                b.step();
                let (asked, astray) = ask_again(&mut b);
                assert_eq!(astray, None, "{attacker:?}");
                decisions += asked;
            }
            assert!(decisions > 100, "{attacker:?} {decisions}");
        }
    }
}
