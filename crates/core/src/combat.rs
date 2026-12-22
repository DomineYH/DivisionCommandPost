//! Close combat, once a minute: assaults, skirmishes of adjacent units, retreats.

use crate::battle::{Env, Event, Out};
use crate::coef::*;
use crate::deploy::passable;
use crate::fx::{Fx, pow_neg09, pow09};
use crate::hex::dist;
use crate::orders::{can_assault, fire_check, lose_target, order_fire, plan_attack};
use crate::path::hex_minutes;
use crate::state::{Hex, Order, State, Unit, UnitIx};
use crate::types::{Side, Terrain, UnitItem, WxKind};
use crate::units::{alive, at, clear_step, hurt, item, kill, maneuver, nation, own};
use crate::vision::spot_now;

/// The target of an attack: a unit itself, or what the ledger tells the built-in AI about it.
pub struct Defender {
    pub item: &'static UnitItem,
    pub idx: usize,
    pub str: Fx,
    pub org: Fx,
    pub ent: i32,
}

impl Defender {
    pub fn unit(env: &Env, s: &State, u: &Unit) -> Defender {
        Defender { item: item(env, s, u), idx: at(u), str: u.str, org: u.org, ent: u.ent }
    }
}

/// Attack, defense and their ratio.
pub struct Estimate {
    pub a: Fx,
    pub d: Fx,
    pub r: Fx,
}

fn effect(str: Fx, org: Fx) -> Fx {
    str.div_int(100) * (EFF_BASE + (EFF_ORG * org).div_int(100))
}

pub fn estimate(env: &Env, s: &State, a: UnitIx, d: &Defender) -> Estimate {
    let (m, unit) = (&env.map, &s.units[a as usize]);
    let (it, from, ter) = (item(env, s, unit), at(unit), m.ter[d.idx]);
    let mut attack = match d.item.arm {
        0 => it.sa,
        2 => it.ha * VS_HEAVY_ARMOR,
        _ => it.ha,
    } * effect(unit.str, unit.org);
    if s.night {
        attack = attack * nation(env, s, unit.side).night;
    }
    if matches!(s.wx.k, WxKind::Storm | WxKind::Snow) {
        attack = attack * ATK_BAD_WX;
    }
    if it.arm > 0 && ter != Terrain::Plain {
        attack = attack * ARMOR_INTO_ROUGH;
    }
    if m.raw.el[d.idx] as i32 - m.raw.el[from] as i32 > UPHILL_M {
        attack = attack * ATK_UPHILL;
    }
    if m.ter[from] == Terrain::River {
        attack = attack * ATK_FROM_RIVER;
    }
    let beside = |(o, x): &(UnitIx, &Unit)| *o != a && dist(m, at(x), d.idx) == 1 && maneuver(item(env, s, x).t);
    let support = own(s, unit.side).filter(beside).count() as i64;
    attack = attack * (Fx::ONE + SUPPORT_EACH.mul_int(support.min(SUPPORT_MAX)));

    let ground = DEF_TER[ter as usize] + if m.town[d.idx] != 0 { DEF_TOWN } else { Fx::ZERO };
    let dug_in = Fx::ONE + DEF_ENT.mul_int((d.ent / ENT_LEVEL) as i64);
    let mut defense = d.item.df * effect(d.str, d.org) * ground * dug_in;
    if it.arm > 0 && d.item.arm == 0 {
        let against_armor = ARMOR_VS_SOFT + d.item.ha.div_int(it.arm as i64 * ARMOR_VS_SOFT_DIV);
        defense = defense * against_armor.clamp(ARMOR_VS_SOFT, Fx::ONE);
    }
    Estimate { a: attack, d: defense, r: attack / defense.max(D_MIN) }
}

/// Falls back to the neighboring hex farthest from the enemies its side knows of (D2b, U3). The hex of any enemy, known
/// or not, is closed. Returns false if there is no hex good enough.
fn retreat(env: &Env, s: &mut State, out: &mut Out, u: UnitIx) -> bool {
    let m = &env.map;
    let unit = &s.units[u as usize];
    let (side, here, it) = (unit.side, at(unit), item(env, s, unit));
    let mut best: Option<(Fx, Hex)> = None;
    for &to in &m.nb[here] {
        let j = to as usize;
        if !m.ter[j].is_land() || !passable(m, it, j) || hex_minutes(env, s, &s.units[u as usize], here, j).is_none() {
            continue;
        }
        if own(s, side.foe()).any(|(_, e)| at(e) == j) {
            continue;
        }
        let (mut nearest, mut adjacent) = (RETREAT_FAR, 0);
        for (_, c) in s.mem[side as usize].iter() {
            let d = dist(m, j, c.idx as usize);
            nearest = nearest.min(d);
            adjacent += (d == 1) as i32;
        }
        let rows_back = match side {
            Side::Attacker => m.row(here) - m.row(j),
            Side::Defender => m.row(j) - m.row(here),
        };
        let known = Fx::from_int(nearest * RETREAT_DIST - adjacent * RETREAT_ADJ);
        let score = known + s.rng.unit() + RETREAT_ROW.mul_int(rows_back as i64);
        if best.is_none_or(|(b, _)| score > b) {
            best = Some((score, to));
        }
    }
    let Some((score, to)) = best else { return false };
    if score < RETREAT_MIN {
        return false;
    }
    let unit = &mut s.units[u as usize];
    unit.idx = Some(to);
    clear_step(unit);
    unit.path.clear();
    unit.order = None;
    unit.mission = None;
    unit.ent = 0;
    unit.retreat_at = s.t;
    unit.emplaced = it.emp == 0;
    unit.setup_left = 0;
    out.events.push(Event::Retreat { unit: u, idx: to });
    true
}

/// Moves into the hex that the enemy has left.
fn seize(env: &Env, s: &mut State, a: UnitIx, to: Hex) {
    let unit = &s.units[a as usize];
    let advances = unit.alive && maneuver(item(env, s, unit).t);
    let open = advances && hex_minutes(env, s, unit, at(unit), to as usize).is_some();
    let unit = &mut s.units[a as usize];
    unit.order = open.then_some(Order::Move { dest: to });
    if open {
        unit.path = vec![to];
    } else if advances {
        unit.path.clear();
    }
}

/// What an attack at ratio `r` costs the unit attacked in an hour: strength and organization.
fn defender_losses(r: Fx) -> (Fx, Fx) {
    ((DEF_LOSS * pow09(r)).clamp(DEF_LOSS_MIN, DEF_LOSS_MAX), DEF_ORG + r.min(R_CAP).mul_int(DEF_ORG_R))
}

fn attacker_losses(r: Fx) -> (Fx, Fx) {
    // Compared before dividing: 1 / r leaves the range for a small r.
    let inverse = if r <= Fx::ONE / R_CAP { R_CAP } else { Fx::ONE / r };
    ((ATK_LOSS * pow_neg09(r)).clamp(ATK_LOSS_MIN, ATK_LOSS_MAX), ATK_ORG + inverse.mul_int(ATK_ORG_R))
}

/// One minute of the assault of `a` on the adjacent unit `d`.
fn assault(env: &Env, s: &mut State, out: &mut Out, a: UnitIx, d: UnitIx) {
    let target = &s.units[d as usize];
    let (side, from) = (target.side, at(target) as Hex);
    let r = estimate(env, s, a, &Defender::unit(env, s, target)).r;
    let k = (ASSAULT_K + s.rng.unit() * ASSAULT_K_SPREAD).div_int(MIN_PER_HOUR);
    if let Some(Order::Attack { on: on @ false, .. }) = &mut s.units[a as usize].order {
        *on = true;
        out.events.push(Event::Assault { unit: a, target: d, idx: from });
    }
    // Final protective fire on the assault by one battery of the defender.
    let formation = at(&s.units[a as usize]) as Hex;
    let ready = |(_, p): &(UnitIx, &Unit)| {
        p.mission.is_none() && s.t - p.fpf_at >= FPF_EVERY_MIN * TICKS_PER_MIN && fire_check(env, s, p, formation).is_none()
    };
    let battery = own(s, side).find(ready).map(|(p, _)| p);
    if let Some(p) = battery {
        s.units[p as usize].fpf_at = s.t;
        order_fire(env, s, p, formation, true);
    }
    let (loss, org) = defender_losses(r);
    hurt(env, s, d, loss * k * ASSAULT_LOSS_SCALE, org * k);
    let (loss, org) = attacker_losses(r);
    hurt(env, s, a, loss * k * ASSAULT_LOSS_SCALE, org * k);
    for u in [a, d] {
        let unit = &mut s.units[u as usize];
        unit.fight_at = s.t;
        unit.fired_at = s.t;
    }

    let hold = Fx::from_int(nation(env, s, side).hold);
    if s.units[d as usize].str <= BREAK_STR {
        kill(env, s, d);
        seize(env, s, a, from);
    } else if s.units[d as usize].org < hold || s.rng.chance((r - ROUT_R).max(Fx::ZERO) * ROUT_P) {
        if retreat(env, s, out, d) {
            seize(env, s, a, from);
        } else {
            hurt(env, s, d, STAND_LOSS, STAND_ORG);
            if s.units[d as usize].str <= BREAK_STR {
                kill(env, s, d);
                seize(env, s, a, from);
            }
        }
    }
    let unit = &mut s.units[a as usize];
    if unit.alive && unit.org < ATTACK_QUIT_ORG && matches!(unit.order, Some(Order::Attack { .. })) {
        unit.order = None;
        unit.path.clear();
    }
    if unit.str <= BREAK_STR {
        kill(env, s, a);
    }
}

/// Fire of `a` on an adjacent unit that it does not assault.
fn skirmish(env: &Env, s: &mut State, a: UnitIx, d: UnitIx) {
    if !can_assault(item(env, s, &s.units[a as usize]).t) {
        return;
    }
    let r = estimate(env, s, a, &Defender::unit(env, s, &s.units[d as usize])).r;
    let k = SKIRMISH_K.div_int(MIN_PER_HOUR);
    let (loss, org) = defender_losses(r);
    hurt(env, s, d, loss * k, org * k * SKIRMISH_ORG);
    for u in [a, d] {
        s.units[u as usize].fight_at = s.t;
    }
}

/// Carries on the attack of a unit that has one: assaults the target once beside it, else goes where it is known to be.
fn press(env: &Env, s: &mut State, out: &mut Out, u: UnitIx) {
    let unit = &s.units[u as usize];
    let Some(Order::Attack { tid, mut toward, ai, .. }) = unit.order else { return };
    if !unit.alive {
        return;
    }
    if ai {
        let Some(c) = s.mem[unit.side as usize].get(&tid) else { return lose_target(env, s, u, toward) };
        toward = c.idx;
        if let Some(Order::Attack { toward: aim, .. }) = &mut s.units[u as usize].order {
            *aim = toward;
        }
    }
    let (unit, target) = (&s.units[u as usize], &s.units[tid as usize]);
    if unit.next.is_some() {
        return;
    }
    // The target itself is read only when adjacent, where it is always observed.
    if target.alive && dist(&env.map, at(unit), at(target)) <= 1 {
        let unit = &mut s.units[u as usize];
        unit.path.clear();
        unit.delay = 0;
        assault(env, s, out, u, tid);
    } else if (unit.path.is_empty() || s.minute % REPLAN_MIN == 0) && !plan_attack(env, s, u, toward) {
        s.units[u as usize].order = None;
    }
}

/// Is `u` assaulting `target`, or ready to?
fn assaults(s: &State, u: UnitIx, target: UnitIx) -> bool {
    let unit = &s.units[u as usize];
    unit.next.is_none() && matches!(unit.order, Some(Order::Attack { tid, .. }) if tid == target)
}

pub fn tick(env: &Env, s: &mut State, out: &mut Out) {
    let units: Vec<UnitIx> = alive(s).map(|(u, _)| u).collect();
    for &u in &units {
        press(env, s, out, u);
    }
    for (i, &a) in units.iter().enumerate() {
        for &b in &units[i + 1..] {
            let (x, y) = (&s.units[a as usize], &s.units[b as usize]);
            if x.side == y.side || !x.alive || !y.alive || dist(&env.map, at(x), at(y)) != 1 {
                continue;
            }
            let (x, y) = (x.side, y.side);
            spot_now(env, s, x, b);
            spot_now(env, s, y, a);
            for (from, to) in [(a, b), (b, a)] {
                if !assaults(s, from, to) {
                    skirmish(env, s, from, to);
                }
            }
        }
    }
    for u in units {
        if s.units[u as usize].str <= BREAK_STR {
            kill(env, s, u);
        }
    }
}
