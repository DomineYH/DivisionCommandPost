//! Artillery, patrols and recovery, once a minute after close combat.

use crate::battle::{Env, Event, Out};
use crate::coef::*;
use crate::deploy::best_by;
use crate::fx::Fx;
use crate::hex::dist;
use crate::orders::{fire_check, order_fire};
use crate::state::{Hex, Mission, State, Unit, UnitIx};
use crate::types::{SIDES, UnitKind};
use crate::units::{at, branch, hurt, item, kill, moving, nation, own};
use crate::vision::{contacts, hex_observed};

fn when(on: bool, factor: Fx) -> Fx {
    if on { factor } else { Fx::ONE }
}

/// The hex of the contact most worth firing at, if it is worth the ammunition. Reads the ledger only: of an unidentified
/// contact no more than its hex (C2), of an identified one what was noted when it was observed (O1, O2).
fn pick_target(env: &Env, s: &State, unit: &Unit) -> Option<Hex> {
    let in_reach = contacts(s, unit.side).filter(|(_, c)| fire_check(env, s, unit, c.idx).is_none());
    let worth = in_reach.map(|(_, c)| {
        let kind = c.ident.as_ref().map_or(TGT_UNKNOWN, |x| {
            let kind = match x.br {
                UnitKind::Art => TGT_ART,
                UnitKind::Arm => TGT_ARM,
                _ => Fx::ONE,
            };
            kind * (Fx::ONE - TGT_ENT.mul_int(if x.en { TGT_ENT_LEVELS } else { 0 })) * when(x.mv, TGT_MOVING)
        });
        let beside = own(s, unit.side).any(|(_, o)| dist(&env.map, at(o), c.idx as usize) == 1);
        let worth = kind * when(beside, TGT_ADJ) * when(env.map.obj_idx.contains(&c.idx), TGT_OBJ);
        (worth, c.idx)
    });
    let (worth, idx) = best_by(worth, |x| x.0)?;
    (unit.ammo >= AMMO_RESERVE || worth >= TGT_URGENT).then_some(idx)
}

pub fn artillery_tick(env: &Env, s: &mut State, out: &mut Out) {
    for u in 0..s.units.len() as UnitIx {
        let it = item(env, s, &s.units[u as usize]);
        let unit = &mut s.units[u as usize];
        if !unit.alive {
            continue;
        }
        if it.emp > 0 {
            emplace(unit, it.emp);
        }
        if it.rng == 0 {
            continue;
        }
        unit.cool = (unit.cool - 1).max(0);
        let ready = unit.emplaced && !moving(unit);
        if let Some(mission) = unit.mission.take() {
            if ready {
                s.units[u as usize].mission = fire(env, s, out, u, mission);
            }
        } else if ready && unit.auto && unit.cool == 0 && unit.ammo >= FIRE_MIN_AMMO {
            let target = pick_target(env, s, &s.units[u as usize]);
            if let Some(to) = target {
                order_fire(env, s, u, to, false);
            }
        }
    }
}

/// Guns on the march are limbered; standing, they take `emp` minutes to emplace.
fn emplace(unit: &mut Unit, emp: i32) {
    if moving(unit) {
        unit.emplaced = false;
        unit.setup_left = 0;
    } else if !unit.emplaced {
        if unit.setup_left <= 0 {
            unit.setup_left = emp;
        }
        unit.setup_left -= 1;
        unit.emplaced = unit.setup_left <= 0;
    }
}

/// One minute of a fire mission. Returns the mission unless it is over.
fn fire(env: &Env, s: &mut State, out: &mut Out, u: UnitIx, mut ms: Mission) -> Option<Mission> {
    if ms.delay > 0 {
        ms.delay -= 1;
        return Some(ms);
    }
    let fp = item(env, s, &s.units[u as usize]).fp;
    let unit = &mut s.units[u as usize];
    let side = unit.side;
    if !ms.started {
        if unit.ammo < FIRE_MIN_AMMO {
            return None;
        }
        ms.started = true;
        unit.ammo -= Fx::ONE;
        out.events.push(Event::Fire { unit: u, idx: ms.idx });
    }
    let obs = hex_observed(s, side, ms.idx);
    ms.obs |= obs;
    let unit = &mut s.units[u as usize];
    unit.fired_at = s.t;
    if s.rng.chance(REVEAL_P) {
        unit.reveal_until = s.t + REVEAL_MIN * TICKS_PER_MIN;
    }
    let shell = (fp * SHELL_A * SHELL_B).div_int(SHELL_ROUNDS) * when(!obs, SHELL_BLIND);
    let shell = shell * env.data.wx[s.wx.k as usize].art;
    let struck: Vec<UnitIx> = own(s, side.foe()).filter(|(_, e)| e.idx == Some(ms.idx)).map(|(e, _)| e).collect();
    for e in struck {
        let exposed = cover(env, s, &s.units[e as usize]);
        let loss = shell * (SHELL_BASE + s.rng.unit() * SHELL_SPREAD) * exposed;
        let men = hurt(env, s, e, loss, loss * SHELL_ORG);
        ms.men += men;
        *ms.hit.entry(e).or_default() += men;
        if s.units[e as usize].str <= BREAK_STR {
            kill(env, s, e);
        }
    }
    ms.left -= 1;
    if ms.left > 0 {
        return Some(ms);
    }
    s.units[u as usize].cool = COOL_MIN;
    None
}

/// The share of a shell's effect that reaches the unit.
fn cover(env: &Env, s: &State, e: &Unit) -> Fx {
    let (m, i) = (&env.map, at(e));
    let dug_in = Fx::ONE - COVER_ENT.mul_int((e.ent / ENT_LEVEL) as i64);
    let ground = COVER_TER[m.ter[i] as usize] * when(m.town[i] != 0, COVER_TOWN);
    ground * dug_in * when(item(env, s, e).arm > 0, COVER_ARMOR) * when(moving(e), COVER_MOVING)
}

/// Patrols that have reached their hex search it and come back.
pub fn patrol_tick(env: &Env, s: &mut State) {
    for u in 0..s.units.len() as UnitIx {
        let unit = &mut s.units[u as usize];
        let Some(p) = unit.patrol.take_if(|p| !unit.alive || s.t >= p.eta) else { continue };
        if !unit.alive {
            continue;
        }
        let foe = unit.side.foe();
        let rec = item(env, s, &s.units[u as usize]).t == UnitKind::Rec;
        let (radius, base) = if rec { (PATROL_RADIUS_REC, PATROL_P_REC) } else { (PATROL_RADIUS, PATROL_P) };
        let searched = |(e, x): (UnitIx, &Unit)| Some((e, dist(&env.map, at(x), p.idx as usize))).filter(|(_, d)| *d <= radius);
        let near: Vec<(UnitIx, i32)> = own(s, foe).filter_map(searched).collect();
        let mut found = false;
        for (e, d) in near {
            let stealth = nation(env, s, foe).stealth as i64;
            let mut chance = base - PATROL_P_DIST.mul_int(d as i64) - PATROL_P_STEALTH.mul_int(stealth);
            if s.night {
                chance -= PATROL_P_NIGHT;
            }
            if env.data.wx[s.wx.k as usize].spot < PATROL_WX_SPOT {
                chance -= PATROL_P_WX;
            }
            if s.rng.chance(chance) {
                s.units[e as usize].id_until = s.t + PATROL_ID_MIN * TICKS_PER_MIN;
                found = true;
            }
        }
        if found && s.rng.chance(PATROL_CAUGHT_P) {
            hurt(env, s, u, PATROL_CAUGHT_LOSS, PATROL_CAUGHT_ORG);
        }
    }
}

/// Organization, entrenchment and ammunition gained in a minute.
pub fn recover_tick(env: &Env, s: &mut State) {
    let m = &env.map;
    let harsh = s.wx.temp <= HARSH_COLD || s.wx.temp >= HARSH_HOT;
    for side in SIDES {
        let hq = branch(env, s, side, UnitKind::Hq).next().map(|(_, u)| at(u));
        let engineers: Vec<usize> = branch(env, s, side, UnitKind::Eng).map(|(_, u)| at(u)).collect();
        let nation = nation(env, s, side);
        for unit in s.units.iter_mut().filter(|u| u.alive && u.side == side) {
            let (it, here) = (&nation.items[unit.item as usize], at(unit));
            let recent = |at: i32| s.t - at < FIGHT_MIN * TICKS_PER_MIN;
            let fighting = recent(unit.fight_at) || recent(unit.hit_at);
            let mut rest = match (fighting, moving(unit)) {
                (true, _) => 0,
                (false, true) => REC_MOVING,
                (false, false) => REC_REST,
            };
            if !fighting && hq.is_some_and(|hq| dist(m, hq, here) <= HQ_RANGE) {
                rest += REC_HQ;
            }
            if harsh {
                rest += REC_HARSH;
            }
            unit.org = (unit.org + Fx::ratio(rest, MIN_PER_HOUR)).clamp(Fx::ZERO, Fx::from_int(100));
            if !moving(unit) && !fighting {
                let helped = it.t == UnitKind::Eng || engineers.iter().any(|&e| dist(m, e, here) == 1);
                unit.ent = ENT_MAX.min(unit.ent + if helped { ENT_ENG } else { ENT_PER_MIN });
            }
            // Nothing is added to a unit without ammunition: its maximum is 0.
            unit.ammo = Fx::from_int(it.ammo).min(unit.ammo + nation.supply.div_int(MIN_PER_HOUR));
        }
    }
}
