//! Saving and restoring a battle: a head that pins format, rules, data and map, then the state (ADR 0001, decision 4).
//!
//! Restoring refuses what no battle can hold: wrong lengths and references, facts that contradict each other, and numbers
//! outside the range the rules can write or calculate with. It does not refuse what merely looks odd but happens in
//! battles: a ledger entry away from the unit's present hex, a routed unit still observed, a routed unit with a step under
//! way, a step into the hex where the unit stands.

use crate::battle::Env;
use crate::canon::Canon;
use crate::coef::*;
use crate::decode::{Decode, DecodeError, Reader};
use crate::fx::Fx;
use crate::orders::patrol_range;
use crate::path::hex_minutes;
use crate::sight::observed;
use crate::state::*;
use crate::types::{MapId, SIDES, Side, Wx, WxKind};
use crate::units::{item, nation};
use crate::weather::env_at;
use std::collections::BTreeSet;
use std::ops::RangeInclusive;

pub const RULE_VERSION: &str = "core-3";
pub const STATE_FORMAT: u16 = 2;
const MAGIC: &[u8; 4] = b"DCPS";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RestoreError {
    /// The head names something else than the running program or the expected battle has.
    Magic,
    Format,
    Rules,
    Data,
    Map,
    Decode(DecodeError),
    /// The named part of the state is one that no battle can hold.
    Invalid(&'static str),
}

impl From<DecodeError> for RestoreError {
    fn from(e: DecodeError) -> RestoreError {
        RestoreError::Decode(e)
    }
}

pub fn write(env: &Env, s: &State) -> Vec<u8> {
    let mut out = MAGIC.to_vec();
    STATE_FORMAT.put(&mut out);
    RULE_VERSION.put(&mut out);
    out.extend_from_slice(&env.data_hash);
    env.map.raw.id.put(&mut out);
    s.put(&mut out);
    out
}

pub fn read(env: &Env, bytes: &[u8]) -> Result<State, RestoreError> {
    let same = |ok: bool, e: RestoreError| if ok { Ok(()) } else { Err(e) };
    let mut r = Reader::new(bytes);
    same(r.bytes(MAGIC.len())? == MAGIC, RestoreError::Magic)?;
    same(u16::read(&mut r)? == STATE_FORMAT, RestoreError::Format)?;
    same(String::read(&mut r)? == RULE_VERSION, RestoreError::Rules)?;
    same(r.bytes(env.data_hash.len())? == env.data_hash, RestoreError::Data)?;
    same(MapId::read(&mut r)? == env.map.raw.id, RestoreError::Map)?;
    let s = State::read(&mut r)?;
    r.end()?;
    validate(env, &s).map_err(RestoreError::Invalid)?;
    Ok(s)
}

fn ensure(ok: bool, what: &'static str) -> Result<(), &'static str> {
    if ok { Ok(()) } else { Err(what) }
}

fn validate(env: &Env, s: &State) -> Result<(), &'static str> {
    let (hexes, units) = (env.map.n(), s.units.len());
    ensure(units <= UnitIx::MAX as usize, "units")?;
    ensure(s.obj_owner.len() == env.map.obj_idx.len(), "obj_owner")?;
    ensure(s.weather.len() == WEATHER_TURNS as usize, "weather")?;
    // The day runs from `lo` to `hi`, chance adds up to half the spread either way, and wet turns are colder.
    let (clim, half) = (&env.scn().clim, TEMP_SPREAD as i32 / 2);
    let temps = clim.lo - half - WET_COOLING.ceil() as i32..=clim.hi + half;
    ensure(s.weather.iter().all(|w| temps.contains(&w.temp)), "weather.temp")?;
    ensure((0..=DUR_MIN).contains(&s.minute), "minute")?;
    ensure(s.t == s.minute * TICKS_PER_MIN, "t")?;
    ensure(s.minute < DUR_MIN || s.phase == Phase::End, "phase")?;
    ensure((s.wx.clone(), s.hour, s.night) == env_at(env.scn(), &s.weather, s.t), "wx, hour, night")?;

    let mut ids = BTreeSet::new();
    for u in &s.units {
        ensure((u.item as usize) < nation(env, s, u.side).items.len(), "unit.item")?;
        ensure(ids.insert(&u.id), "unit.id")?;
    }
    // More men than fought here cannot have been lost. The slack covers the rounding of many small losses.
    let men: i32 = s.units.iter().map(|u| item(env, s, u).men + 1).sum();
    let toll = Fx::ZERO..=Fx::from_int(men);
    // Every step is slowest under this sky (`coef.rs`: snow slows no more than a storm). The one under which a step began
    // may have passed, so the present one is no measure.
    let storm = State { wx: Wx { k: WxKind::Storm, ..s.wx.clone() }, night: true, ..s.clone() };
    s.units.iter().try_for_each(|u| unit(env, s, &storm, u, &toll))?;

    for side in SIDES {
        let k = side as usize;
        ensure(toll.contains(&s.sides[k].lost), "sides.lost")?;
        ensure((0..=units as i32).contains(&s.sides[k].kills), "sides.kills")?;
        ensure(s.vis[k].len() == hexes, "vis")?;
        ensure(s.ai_tgt[k].len() == units && s.ai_tgt[k].iter().flatten().all(|&i| on_map(env, i)), "ai_tgt")?;
        ensure(s.ghosts[k].iter().all(|x| on_map(env, x.idx) && (0..=s.t).contains(&x.t)), "ghosts")?;
        ledger(env, s, side)?;
        sight(env, s, side)?;
    }
    Ok(())
}

fn on_map(env: &Env, i: Hex) -> bool {
    (i as usize) < env.map.n()
}

fn is_foe(s: &State, side: Side, e: UnitIx) -> bool {
    s.units.get(e as usize).is_some_and(|e| e.side != side)
}

fn unit(env: &Env, s: &State, storm: &State, u: &Unit, toll: &RangeInclusive<Fx>) -> Result<(), &'static str> {
    let it = item(env, s, u);
    let on_map = |i: Hex| on_map(env, i);
    let past = NEVER..=s.t;
    // Orders and patrols are given in the battle, so never before its first tick.
    let given = 0..=s.t;
    let percent = Fx::ZERO..=Fx::from_int(100);
    ensure(u.idx.is_none_or(on_map), "unit.idx")?;
    ensure(!u.alive || u.idx.is_some(), "unit.alive")?;
    ensure(percent.contains(&u.str), "unit.str")?;
    ensure(percent.contains(&u.org), "unit.org")?;
    ensure((0..=ENT_MAX).contains(&u.ent), "unit.ent")?;
    ensure((Fx::ZERO..=Fx::from_int(it.ammo)).contains(&u.ammo), "unit.ammo")?;
    let step = match u.next {
        None => (u.step_el, u.step_ticks, u.step_min) == (0, 0, Fx::ONE),
        Some(i) => on_map(i) && (0..u.step_ticks).contains(&u.step_el),
    };
    ensure(step, "unit.next")?;
    let slowest = u.idx.zip(u.next).and_then(|(from, to)| hex_minutes(env, storm, u, from, to)).map_or(0, |c| c.ticks(CONTACT_MULT));
    ensure(u.step_ticks <= slowest, "unit.step_ticks")?;
    ensure(u.path.iter().all(|&i| on_map(i)), "unit.path")?;
    let order = match &u.order {
        None => true,
        Some(Order::Move { dest }) => on_map(*dest),
        Some(Order::Attack { tid, since, toward, .. }) => on_map(*toward) && is_foe(s, u.side, *tid) && given.contains(since),
    };
    ensure(order, "unit.order")?;
    // Only guns limber up, and only they emplace. The minute in which they begin to emplace is taken off at once.
    ensure((0..=it.emp * LIMBER_TICKS_PER_EMP).contains(&u.delay), "unit.delay")?;
    ensure((0..it.emp.max(1)).contains(&u.setup_left), "unit.setup_left")?;
    let mission = u.mission.as_ref().is_none_or(|m| {
        let hit = m.hit.iter().all(|(&e, men)| is_foe(s, u.side, e) && toll.contains(men));
        on_map(m.idx) && (1..=FIRE_ROUNDS).contains(&m.left) && toll.contains(&m.men) && hit
    });
    ensure(mission, "unit.mission")?;
    // Fire at a hex that nobody observes takes longest to begin.
    ensure(u.mission.as_ref().is_none_or(|m| (0..=FIRE_DELAY_BLIND).contains(&m.delay)), "unit.mission.delay")?;
    ensure((0..=COOL_MIN).contains(&u.cool), "unit.cool")?;
    let patrol = u.patrol.as_ref().is_none_or(|p| on_map(p.idx) && on_map(p.from) && given.contains(&p.t0));
    ensure(patrol, "unit.patrol")?;
    // A patrol that is due comes back within the minute; the others were sent no farther than the branch may.
    let back = s.t + TICKS_PER_MIN..=s.t + patrol_range(it) * PATROL_MIN_PER_HEX * TICKS_PER_MIN;
    ensure(u.patrol.as_ref().is_none_or(|p| back.contains(&p.eta)), "unit.patrol.eta")?;
    ensure((0..=s.minute).contains(&u.wait), "unit.wait")?;
    ensure(u.post.is_none_or(on_map), "unit.post")?;
    ensure([u.fired_at, u.hit_at, u.fight_at, u.retreat_at, u.fpf_at].iter().all(|t| past.contains(t)), "unit times")?;
    // An ambush, a patrol and contact identify a unit; its own fire reveals it.
    let until = |minutes: i32| NOT_SEEN..=s.t + minutes * TICKS_PER_MIN;
    ensure(until(AMBUSH_ID_MIN.max(PATROL_ID_MIN).max(CONTACT_ID_MIN)).contains(&u.id_until), "unit.id_until")?;
    ensure(until(REVEAL_MIN).contains(&u.reveal_until), "unit.reveal_until")?;
    ensure(toll.contains(&u.lost), "unit.lost")
}

/// `seen` and `mem` tell the same contacts at the same level, all of them enemies.
fn ledger(env: &Env, s: &State, side: Side) -> Result<(), &'static str> {
    let (seen, mem) = (&s.seen[side as usize], &s.mem[side as usize]);
    for (e, c) in mem.iter() {
        ensure(is_foe(s, side, *e) && on_map(env, c.idx) && (0..=s.t).contains(&c.t), "mem")?;
        if let Some(x) = &c.ident {
            let it = item(env, s, &s.units[*e as usize]);
            ensure(x.br == it.t && (AP_MIN..=it.men + AP_STEP / 2).contains(&x.ap), "mem.ident")?;
        }
    }
    let level = |e: UnitIx| mem.get(&e).map_or(0, |c| if c.ident.is_some() { 2 } else { 1 });
    ensure(seen.len() == s.units.len() && seen.iter().enumerate().all(|(e, &lv)| lv == level(e as UnitIx)), "seen")
}

/// The contacts shown are the living entries of `mem`, each under a number of its own that has been given out.
fn sight(env: &Env, s: &State, side: Side) -> Result<(), &'static str> {
    let x = &s.sight[side as usize];
    let (mut units, mut numbers) = (BTreeSet::new(), BTreeSet::new());
    for c in &x.contacts {
        let entry = observed(s, side).find(|(e, _)| *e == c.unit);
        ensure(entry.is_some_and(|(_, m)| m.idx == c.idx && m.ident == c.ident) && units.insert(c.unit), "sight.contacts")?;
        ensure((1..=x.issued).contains(&c.no) && numbers.insert(c.no), "sight.no")?;
    }
    ensure(x.contacts.len() == observed(s, side).count() && x.contacts.is_sorted_by_key(|c| c.idx), "sight.contacts")?;
    // Every enemy unit gets at most one number in a minute, the one before the first included.
    let foes = s.units.iter().filter(|u| u.side != side).count() as u32;
    ensure(x.issued <= (s.minute as u32 + 1) * foes, "sight.issued")?;
    let ghosts = x.ghosts.iter().all(|g| on_map(env, g.idx) && (0..=s.t).contains(&g.t) && g.t % TICKS_PER_MIN == 0);
    ensure(ghosts, "sight.ghosts")?;
    ensure((Fx::ZERO..=s.sides[side.foe() as usize].lost).contains(&x.seen_loss), "sight.seen_loss")
}
