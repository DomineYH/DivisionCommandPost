//! The decision of one unit, by branch.

use super::doctrine::Grade;
use super::infiltrate::{ends_right, go_around, infiltrates};
use super::*;
use crate::combat::estimate;
use crate::orders::{fire_check, order_fire, order_patrol, order_stop};
use crate::path::path_to;
use crate::state::{Mem, Unit};
use crate::units::branch;

/// The nearest contact: its hex and distance.
type Threat = Option<(Hex, i32)>;

pub fn think(env: &Env, s: &mut State, out: &mut Out, u: UnitIx) {
    let unit = &s.units[u as usize];
    let threat = nearest(&env.map, at(unit), contacts(s, unit.side).map(|(_, c)| c.idx));
    match item(env, s, unit).t {
        UnitKind::Art | UnitKind::Mor => artillery(env, s, out, u, threat),
        UnitKind::Hq => {
            if within(threat, EVADE_HQ) && !moving(unit) {
                fall_back(env, s, out, u, AiReason::EvadeHq, EVADE_HQ_ROWS);
            }
        }
        UnitKind::Rec => reconnaissance(env, s, out, u, threat),
        kind => maneuver(env, s, out, u, threat, kind),
    }
}

fn within(threat: Threat, distance: i32) -> bool {
    threat.is_some_and(|(_, d)| d <= distance)
}

fn artillery(env: &Env, s: &mut State, out: &mut Out, u: UnitIx, threat: Threat) {
    let m = &env.map;
    let unit = &s.units[u as usize];
    let (side, here, it) = (unit.side, at(unit), item(env, s, unit));
    if within(threat, EVADE_ART) {
        if !moving(unit) {
            fall_back(env, s, out, u, AiReason::EvadeArtillery, EVADE_ART_ROWS);
        }
        return;
    }
    if unit.mission.is_some() || moving(unit) {
        return;
    }
    if side == Side::Attacker {
        let front = best_by(branch(env, s, side, UnitKind::Inf).map(|(_, x)| at(x)), |&i| m.row(i));
        if let Some(front) = front
            && dist(m, here, front) * ART_FRONT_DEN > it.rng * ART_FRONT_NUM
        {
            let behind = ART_BEHIND_MAX.min(it.rng / ART_BEHIND_DIV);
            let to = free_near(env, s, u, ix(m, m.col(front), m.row(front) - behind));
            if let Some(to) = to.filter(|&to| dist(m, to, here) > ART_MOVE_MIN) {
                return move_to(env, s, out, u, AiReason::AdvanceArtillery, to);
            }
        }
    }
    let full = unit.ammo >= Fx::from_int(it.ammo) - GHOST_FIRE_AMMO;
    if unit.emplaced && full && s.rng.chance(GHOST_FIRE_P) {
        let unit = &s.units[u as usize];
        let in_reach = |i: &Hex| fire_check(env, s, unit, *i).is_none();
        let ghosts: Vec<Hex> = s.ghosts[side as usize].iter().map(|x| x.idx).filter(in_reach).collect();
        if !ghosts.is_empty() {
            let to = ghosts[s.rng.below(ghosts.len() as u32) as usize];
            if order_fire(env, s, u, to, false) {
                note(s, out, u, AiReason::FireOnGhost, AiAct::Fire(to));
            }
        }
    }
}

fn reconnaissance(env: &Env, s: &mut State, out: &mut Out, u: UnitIx, threat: Threat) {
    let m = &env.map;
    let unit = &s.units[u as usize];
    let (side, here, atk) = (unit.side, at(unit), unit.side == Side::Attacker);
    // Objectives that the side does not hold.
    let open: Vec<Hex> = m.obj_idx.iter().zip(&s.obj_owner).filter(|(_, owner)| **owner != side).map(|(&i, _)| i).collect();
    if within(threat, EVADE_REC) {
        if !moving(unit) {
            fall_back(env, s, out, u, AiReason::EvadeRecon, EVADE_REC_ROWS);
        }
    } else if !moving(unit)
        && (atk || s.t > REC_WAIT_MIN * TICKS_PER_MIN)
        && let Some((to, d)) = nearest(m, here, open.iter().copied())
        && d > REC_OBJ_FAR
    {
        // Stops short of the objective.
        let mut path = path_to(env, s, u, to, false).or_else(|| path_to(env, s, u, to, true)).unwrap_or_default();
        path.truncate(path.len().saturating_sub(REC_STANDOFF));
        if let Some(&dest) = path.last() {
            let unit = &mut s.units[u as usize];
            unit.path = path;
            unit.order = Some(Order::Move { dest });
            note(s, out, u, AiReason::AdvanceRecon, AiAct::Move(dest));
        }
    }
    if s.units[u as usize].patrol.is_some() {
        return;
    }
    let in_range = |i: &Hex| (1..=REC_PATROL).contains(&dist(m, here, *i));
    let ghost = s.ghosts[side as usize].iter().map(|x| x.idx).find(in_range);
    let known = ghost.or_else(|| nearest(m, here, open.into_iter().filter(in_range)).map(|(i, _)| i));
    let to = known.unwrap_or_else(|| {
        let q = m.col(here) + s.rng.below(REC_SCATTER) as i32 - REC_SCATTER_BACK;
        ix(m, q, m.row(here) + if atk { REC_AHEAD } else { -REC_AHEAD })
    });
    if order_patrol(env, s, u, to) {
        note(s, out, u, AiReason::Patrol, AiAct::Patrol(to));
    }
}

/// The ratio at which the unit attacks.
fn ratio_needed(env: &Env, s: &State, unit: &Unit) -> Fx {
    let night_attack = env.data.doctrine[nation(env, s, unit.side).key as usize].night_attack;
    let side = if unit.side == Side::Attacker { THR_ATK } else { THR_DEF };
    let light = match (night_attack, s.night) {
        (Some(Grade::High), true) => THR_NIGHT_STRONG,
        (Some(Grade::High), false) => THR_DAY_STRONG,
        (Some(Grade::Low), true) => THR_NIGHT_WEAK,
        _ => Fx::ONE,
    };
    (side * light - THR_WAIT.mul_int(unit.wait as i64)).max(THR_MIN)
}

/// Infantry, armor, engineers and anti-tank units.
fn maneuver(env: &Env, s: &mut State, out: &mut Out, u: UnitIx, threat: Threat, kind: UnitKind) {
    let m = &env.map;
    let unit = &s.units[u as usize];
    let (side, here, mv, post) = (unit.side, at(unit), moving(unit), unit.post);
    let atk = side == Side::Attacker;
    let needed = ratio_needed(env, s, unit);
    let on_objective = |i: Hex| m.obj_idx.contains(&i);
    // Contacts in the next hex are always identified.
    let beside = |(_, c): &(UnitIx, &Mem)| c.ident.is_some() && dist(m, here, c.idx) == 1;
    let adjacent: Vec<UnitIx> = contacts(s, side).filter(beside).map(|(e, _)| e).collect();

    if let Some(Order::Attack { tid, .. }) = unit.order {
        let target = seen_as(env, s, side, tid).filter(|_| adjacent.contains(&tid));
        if target.is_some_and(|d| estimate(env, s, u, &d).r < needed * BREAK_R) && unit.org < BREAK_ORG {
            let unit = &mut s.units[u as usize];
            order_stop(unit);
            unit.wait = 0;
            note(s, out, u, AiReason::BreakOff, AiAct::Stop);
        }
        return;
    }
    if (unit.str < WITHDRAW_STR || unit.org < WITHDRAW_ORG)
        && let Some((enemy, d)) = threat
        && d <= WITHDRAW_DIST
    {
        if !mv {
            match post {
                Some(post) if !atk && dist(m, post, enemy) > WITHDRAW_DIST => {
                    move_to(env, s, out, u, AiReason::Withdraw, post);
                }
                _ => fall_back(env, s, out, u, AiReason::Withdraw, WITHDRAW_ROWS),
            }
        }
        return;
    }
    if kind == UnitKind::At {
        let lead = nearest(m, here, branch(env, s, side, UnitKind::Inf).map(|(_, x)| at(x)));
        if let Some((lead, d)) = lead
            && atk
            && !mv
            && d > AT_FOLLOW
            && let Some(to) = free_near(env, s, u, lead)
        {
            move_to(env, s, out, u, AiReason::FollowInfantry, to);
        }
        let is_armor = |d: &Defender| d.item.t == UnitKind::Arm;
        let armor = adjacent.into_iter().find_map(|e| seen_as(env, s, side, e).filter(is_armor).map(|d| (e, d)));
        if let Some((e, d)) = armor
            && estimate(env, s, u, &d).r >= AT_ARMOR_R
        {
            attack(env, s, out, u, AiReason::AttackArmor, e);
        }
        return;
    }

    let target = s.ai_tgt[side as usize][u as usize].filter(|&to| to != here);
    if let Some(to) = target
        && infiltrates(env, s, u)
        && !contacts(s, side).any(|(e, c)| c.idx == to && adjacent.contains(&e))
        && go_around(env, s, out, u, to)
    {
        debug_assert!(ends_right(env, s, u, to), "minute {} unit {u} to {to}: {:?}", s.minute, s.units[u as usize]);
        s.units[u as usize].wait = 0;
        return;
    }

    let ratios = adjacent.iter().filter_map(|&e| {
        let d = seen_as(env, s, side, e)?;
        Some((e, estimate(env, s, u, &d).r * if on_objective(d.idx) { OBJ_BONUS } else { Fx::ONE }))
    });
    if let Some((e, r)) = best_by(ratios, |x| x.1) {
        if r >= needed {
            attack(env, s, out, u, AiReason::AttackAdjacent, e);
            s.units[u as usize].wait = 0;
            return;
        }
        s.units[u as usize].wait += 1;
    } else {
        s.units[u as usize].wait = 0;
    }

    let unit = &s.units[u as usize];
    if atk {
        if let Some(to) = target
            && (adjacent.is_empty() || unit.wait >= WAIT_PUSH)
        {
            go_to(env, s, out, u, AiReason::GoToObjective, to);
        }
        return;
    }
    let on_post = unit.idx == post && !mv;
    let lost = target.filter(|&to| Some(to) != post && unit.org > RETAKE_ORG && dist(m, here, to) <= RETAKE_DIST);
    if let Some(to) = lost.filter(|_| !(on_post && on_objective(here))) {
        go_to(env, s, out, u, AiReason::RetakeObjective, to);
    } else if let Some(post) = post
        && !on_post
        && !mv
        && unit.org > RETURN_ORG
        && adjacent.is_empty()
    {
        move_to(env, s, out, u, AiReason::ReturnToPost, post);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::Doctrine;
    use crate::battle::Battle;
    use crate::data::{DataSet, FIXED};
    use crate::probe::Matchup;
    use crate::types::{MapId, NationId, SIDES};

    /// The formula of ai.ts:53, which reads the night factor of the nation.
    fn by_night_factor(night: Fx, dark: bool, side: Side, wait: i64) -> Fx {
        let (strong, weak) = (Fx::ratio(110, 100), Fx::ratio(85, 100));
        let base = if side == Side::Attacker { Fx::ratio(85, 100) } else { Fx::ratio(125, 100) };
        let light = match dark {
            true if night > strong => Fx::ratio(75, 100),
            true if night < weak => Fx::ratio(115, 100),
            false if night > strong => Fx::ratio(115, 100),
            _ => Fx::ONE,
        };
        (base * light - Fx::ratio(10, 100).mul_int(wait)).max(Fx::ratio(50, 100))
    }

    /// `ratio_needed` of a unit of either side in every case: side, dark, wait.
    fn needed(data: &'static DataSet, n: NationId) -> Vec<((Side, bool, i32), Fx)> {
        let matchup = Matchup { map: MapId::Dabu, nations: [n; 2], seed: 1, commanders: [Commander::Manual; 2] };
        let mut b = Battle::new(data, &matchup.auto(&FIXED, 100)).unwrap();
        let mut out = Vec::new();
        for side in SIDES {
            let u = b.s.units.iter().position(|u| u.side == side).unwrap();
            for (dark, wait) in [false, true].into_iter().flat_map(|dark| (0..=8).map(move |wait| (dark, wait))) {
                b.s.night = dark;
                b.s.units[u].wait = wait;
                out.push(((side, dark, wait), ratio_needed(&b.env, &b.s, &b.s.units[u])));
            }
        }
        out
    }

    #[test]
    fn the_fixed_data_need_the_ratios_of_the_typescript_engine() {
        let mut cases = 0;
        for n in FIXED.nations {
            for ((side, dark, wait), got) in needed(&FIXED, n.key) {
                assert_eq!(got, by_night_factor(n.night, dark, side, wait as i64), "{:?} {side:?} dark {dark} wait {wait}", n.key);
                cases += 1;
            }
        }
        assert_eq!(cases, 144);
    }

    /// Without a finding the ROK of `FIXED` fights at night as by day, though its night factor is weak.
    #[test]
    fn no_finding_is_the_middle_grade() {
        const NONE: Doctrine = Doctrine::new(None, None, None, None, None, None);
        static BARE: DataSet = DataSet { doctrine: &[NONE; 4], ..FIXED };
        for ((side, dark, wait), got) in needed(&BARE, NationId::Rok) {
            assert_eq!(got, by_night_factor(Fx::ONE, dark, side, wait as i64), "{side:?} dark {dark} wait {wait}");
        }
    }
}
