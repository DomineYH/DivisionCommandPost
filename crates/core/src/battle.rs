//! A battle: setup, the order of a minute, orders from outside, end and score.

use crate::canon::{Canon, canon_enum, sha256, sha256_hex};
use crate::coef::*;
use crate::data::DataSet;
use crate::decode::state_struct;
use crate::fx::Fx;
use crate::hex::{Map, dist, prep_map};
use crate::movement::move_units;
use crate::orders::*;
use crate::path::{path_to, start_of};
use crate::replay::{Command, Input};
use crate::rng::Rng;
use crate::save::{self, RestoreError};
use crate::state::*;
use crate::types::{MapId, Nation, NationId, SIDES, Scenario, Side, UnitItem};
use crate::units::{item, maneuver, nation, own};
use crate::vision;
use crate::weather::{gen_weather, set_env};
use std::collections::BTreeSet;

pub use crate::orders::Reject;

/// What never changes during a battle.
pub struct Env {
    pub data: &'static DataSet,
    pub map: Map,
    /// SHA-256 of the canonical bytes of `data`: the data version.
    pub data_hash: [u8; 32],
}

impl Env {
    pub fn new(data: &'static DataSet, map: MapId) -> Env {
        let mut bytes = Vec::new();
        data.put(&mut bytes);
        Env { data, map: prep_map(&data.maps[map as usize]), data_hash: sha256(&bytes) }
    }
    pub fn scn(&self) -> &'static Scenario {
        &self.data.scenarios[self.map.raw.id as usize]
    }
}

canon_enum! {
    pub enum EndReason {
        Time = 0,
        Annihilation = 1,
    }
    /// Why the built-in AI gave an order.
    pub enum AiReason {
        EvadeArtillery = 0,
        AdvanceArtillery = 1,
        FireOnGhost = 2,
        EvadeHq = 3,
        EvadeRecon = 4,
        AdvanceRecon = 5,
        Patrol = 6,
        BreakOff = 7,
        Withdraw = 8,
        ReturnToPost = 9,
        FollowInfantry = 10,
        AttackArmor = 11,
        AttackAdjacent = 12,
        RetakeObjective = 13,
        GoToObjective = 14,
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum AiAct {
    Move(Hex),
    Attack(UnitIx),
    Fire(Hex),
    Patrol(Hex),
    Stop,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct AiOrder {
    pub minute: i32,
    pub unit: UnitIx,
    pub reason: AiReason,
    pub act: AiAct,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Event {
    /// An assault begins on the target in `idx`.
    Assault { unit: UnitIx, target: UnitIx, idx: Hex },
    /// The unit ran into an enemy it had not seen.
    Ambush { unit: UnitIx, target: UnitIx, idx: Hex },
    /// The first minute of fire for effect.
    Fire { unit: UnitIx, idx: Hex },
    /// The unit fell back to `idx`.
    Retreat { unit: UnitIx, idx: Hex },
    Capture { obj: u8, side: Side },
}

/// What happened since it was last taken. Not part of the state: the rules only write it.
#[derive(Default)]
pub struct Out {
    pub ai: Vec<AiOrder>,
    pub events: Vec<Event>,
}

state_struct! {
    pub struct SideSetup {
        pub nation: NationId,
        pub commander: Commander,
    }

    /// `idx` is absent for a unit that found no room; it takes no part in the battle.
    pub struct UnitSetup {
        pub id: String,
        pub side: Side,
        pub item: u8,
        pub name: String,
        pub grp: String,
        pub idx: Option<Hex>,
    }

    /// The order of `units` is their numbering.
    pub struct Setup {
        pub map: MapId,
        pub seed: u32,
        pub sides: [SideSetup; 2],
        pub units: Vec<UnitSetup>,
    }
}

/// The unit, by its place in the setup, that cannot be set up.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum SetupError {
    Item(usize),
    OffMap(usize),
    RepeatedId(usize),
    TooManyUnits,
}

/// An order or aim names a hex that the map does not have. Unlike a `Reject`, no player can cause it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct OffMap(pub Hex);

pub struct Battle {
    pub(crate) env: Env,
    pub(crate) s: State,
    pub(crate) out: Out,
}

impl Battle {
    pub fn new(data: &'static DataSet, setup: &Setup) -> Result<Battle, SetupError> {
        let env = Env::new(data, setup.map);
        let items = |side: Side| data.nations[setup.sides[side as usize].nation as usize].items;
        if setup.units.len() > UnitIx::MAX as usize {
            return Err(SetupError::TooManyUnits);
        }
        let mut ids = BTreeSet::new();
        for (i, u) in setup.units.iter().enumerate() {
            if u.item as usize >= items(u.side).len() {
                return Err(SetupError::Item(i));
            }
            if u.idx.is_some_and(|h| h as usize >= env.map.n()) {
                return Err(SetupError::OffMap(i));
            }
            if !ids.insert(&u.id) {
                return Err(SetupError::RepeatedId(i));
            }
        }
        let mut rng = Rng::from_seed(setup.seed);
        let weather = gen_weather(env.scn(), &mut rng, WEATHER_TURNS);
        let n = setup.units.len();
        let s = State {
            t: 0,
            minute: 0,
            rng,
            phase: Phase::Run,
            units: setup.units.iter().map(|u| new_unit(u, &setup.sides, &items(u.side)[u.item as usize])).collect(),
            obj_owner: vec![Side::Defender; env.map.obj_idx.len()],
            wx: weather[0].clone(),
            weather,
            hour: 0,
            night: false,
            sides: setup.sides.each_ref().map(|x| SideState { nation: x.nation, commander: x.commander, lost: Fx::ZERO, kills: 0 }),
            seen: [vec![0; n], vec![0; n]],
            mem: Default::default(),
            ghosts: Default::default(),
            vis: Default::default(),
            ai_tgt: [vec![None; n], vec![None; n]],
        };
        let mut b = Battle { env, s, out: Out::default() };
        set_env(&b.env, &mut b.s);
        vision::update(&b.env, &mut b.s);
        Ok(b)
    }

    pub fn minute(&self) -> i32 {
        self.s.minute
    }

    /// One minute: four ticks of movement, then the rest of the rules. Nothing happens once the battle has ended.
    pub fn step(&mut self) {
        if self.s.phase == Phase::End {
            return;
        }
        for _ in 0..TICKS_PER_MIN {
            move_units(&self.env, &mut self.s, &mut self.out);
            self.s.t += 1;
        }
        self.s.minute += 1;
        self.minute_tick();
    }

    fn minute_tick(&mut self) {
        let (env, s) = (&self.env, &mut self.s);
        set_env(env, s);
        vision::update(env, s);
        let holds = |side| own(s, side).any(|(_, u)| maneuver(item(env, s, u).t));
        if s.minute >= DUR_MIN || !SIDES.into_iter().all(holds) {
            s.phase = Phase::End;
        }
    }

    pub fn ended(&self) -> Option<EndReason> {
        match self.s.phase {
            Phase::Run => None,
            Phase::End if self.s.minute >= DUR_MIN => Some(EndReason::Time),
            Phase::End => Some(EndReason::Annihilation),
        }
    }

    /// The value of the objectives held, and a point for every 800 enemy losses.
    pub fn score(&self) -> [i32; 2] {
        SIDES.map(|side| {
            let objs = self.env.map.raw.objs.iter().zip(&self.s.obj_owner);
            let held: i32 = objs.filter(|(_, owner)| **owner == side).map(|(o, _)| o.vp).sum();
            held + (self.s.sides[side.foe() as usize].lost.raw() / (SCORE_MEN * Fx::ONE.raw())) as i32
        })
    }

    /// Would the rules take this order? Touches nothing.
    pub fn check(&self, side: Side, unit: &str, c: &Command) -> Result<Option<Reject>, OffMap> {
        if let Some(i) = c.hex() {
            self.on_map(i)?;
        }
        Ok(self.judge(side, unit, c))
    }

    fn judge(&self, side: Side, unit: &str, c: &Command) -> Option<Reject> {
        let (env, s) = (&self.env, &self.s);
        let Some(u) = self.unit_ix(unit) else { return Some(Reject::UnknownUnit) };
        let me = &s.units[u as usize];
        if me.side != side {
            return Some(Reject::NotOwn);
        }
        match c {
            Command::Move { .. } if !me.alive => Some(Reject::Dead),
            Command::Move { to } => path_to(env, s, u, *to, false).is_none().then_some(Reject::NoPath),
            Command::Attack { target, toward } => {
                let Some(e) = self.unit_ix(target) else { return Some(Reject::UnknownUnit) };
                if !me.alive || !can_assault(item(env, s, me).t) || s.units[e as usize].side == side {
                    return Some(Reject::CannotAttack);
                }
                let near = dist(&env.map, start_of(me), *toward as usize) <= 1;
                (!near && path_to(env, s, u, *toward, true).is_none()).then_some(Reject::NoPath)
            }
            Command::Fire { to } => fire_check(env, s, me, *to),
            Command::Patrol { to } => (!can_patrol(env, s, me, *to)).then_some(Reject::PatrolUnavailable),
            Command::Stop => None,
        }
    }

    /// Gives the order and returns what `check` says of it. An attack without a path still cancels the present order.
    pub fn apply(&mut self, side: Side, unit: &str, c: &Command) -> Result<Option<Reject>, OffMap> {
        let why = self.check(side, unit, c)?;
        if matches!(why, Some(Reject::UnknownUnit | Reject::NotOwn)) {
            return Ok(why);
        }
        let target = if let Command::Attack { target, .. } = c { self.unit_ix(target) } else { None };
        let Some(u) = self.unit_ix(unit) else { return Ok(why) };
        let (env, s) = (&self.env, &mut self.s);
        match (c, target) {
            (Command::Move { to }, _) => _ = order_move(env, s, u, *to),
            (Command::Attack { toward, .. }, Some(e)) => _ = order_attack(env, s, u, e, *toward, false),
            (Command::Attack { .. }, None) => {}
            (Command::Fire { to }, _) => _ = order_fire(env, s, u, *to, false),
            (Command::Patrol { to }, _) => _ = order_patrol(env, s, u, *to),
            (Command::Stop, _) => order_stop(&mut s.units[u as usize]),
        }
        Ok(why)
    }

    /// Points an attack at the hex where its side now knows the target to be. `None` means the target is lost: the attack
    /// becomes a move to the last such hex. Returns whether anything changed.
    pub fn aim(&mut self, unit: &str, toward: Option<Hex>) -> Result<bool, OffMap> {
        if let Some(i) = toward {
            self.on_map(i)?;
        }
        let Some(u) = self.unit_ix(unit) else { return Ok(false) };
        let me = &mut self.s.units[u as usize];
        let Some(Order::Attack { toward: aim, .. }) = &mut me.order else { return Ok(false) };
        if !me.alive {
            return Ok(false);
        }
        let Some(to) = toward else {
            let last = *aim;
            lose_target(&self.env, &mut self.s, u, last);
            return Ok(true);
        };
        let changed = *aim != to;
        *aim = to;
        Ok(changed)
    }

    pub fn set_commander(&mut self, side: Side, mode: Commander) {
        let (env, s) = (&self.env, &mut self.s);
        s.sides[side as usize].commander = mode;
        if s.phase == Phase::End || mode == Commander::Manual {
            return;
        }
        let items = nation(env, s, side).items;
        for u in s.units.iter_mut().filter(|u| u.alive && u.side == side) {
            if items[u.item as usize].rng > 0 && !u.manual {
                u.auto = true;
            }
            u.post = u.post.or(u.idx);
        }
    }

    /// Takes a unit out of the hands of the side's AI commander, or gives it back.
    pub fn set_manual(&mut self, unit: &str, on: bool) {
        let Some(u) = self.unit_ix(unit) else { return };
        let me = &self.s.units[u as usize];
        let gun = self.item(u).rng > 0;
        let ai = self.s.sides[me.side as usize].commander != Commander::Manual && self.s.phase == Phase::Run;
        let me = &mut self.s.units[u as usize];
        me.manual = on;
        me.wait = 0;
        if gun {
            me.auto = !on && (ai || me.auto);
        }
    }

    /// One recorded input.
    pub fn feed(&mut self, input: &Input) -> Result<(), OffMap> {
        match input {
            Input::Order { side, unit, cmd } => _ = self.apply(*side, unit, cmd)?,
            Input::Aim { unit, toward } => _ = self.aim(unit, *toward)?,
            Input::Commander { side, mode } => self.set_commander(*side, *mode),
            Input::Manual { unit, on } => self.set_manual(unit, *on),
        }
        Ok(())
    }

    pub fn take_ai_orders(&mut self) -> Vec<AiOrder> {
        std::mem::take(&mut self.out.ai)
    }

    pub fn take_events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.out.events)
    }

    /// The canonical bytes of the state, with their head.
    pub fn save(&self) -> Vec<u8> {
        save::write(&self.env, &self.s)
    }

    /// The battle that `save` wrote, if it was fought on `map` under these rules and data.
    pub fn restore(data: &'static DataSet, map: MapId, bytes: &[u8]) -> Result<Battle, RestoreError> {
        let env = Env::new(data, map);
        let s = save::read(&env, bytes)?;
        Ok(Battle { env, s, out: Out::default() })
    }

    /// The state hash: SHA-256 of `save`, in lowercase hexadecimal.
    pub fn hash(&self) -> String {
        sha256_hex(&self.save())
    }

    pub fn state(&self) -> &State {
        &self.s
    }

    pub fn map(&self) -> &Map {
        &self.env.map
    }

    pub fn item(&self, u: UnitIx) -> &'static UnitItem {
        item(&self.env, &self.s, &self.s.units[u as usize])
    }

    pub fn nation(&self, side: Side) -> &'static Nation {
        nation(&self.env, &self.s, side)
    }

    pub fn unit_ix(&self, id: &str) -> Option<UnitIx> {
        self.s.units.iter().position(|u| u.id == id).map(|i| i as UnitIx)
    }

    fn on_map(&self, i: Hex) -> Result<(), OffMap> {
        if (i as usize) < self.env.map.n() { Ok(()) } else { Err(OffMap(i)) }
    }
}

fn new_unit(x: &UnitSetup, sides: &[SideSetup; 2], it: &UnitItem) -> Unit {
    let deployed = x.idx.is_some();
    Unit {
        id: x.id.clone(),
        side: x.side,
        item: x.item,
        name: x.name.clone(),
        grp: x.grp.clone(),
        idx: x.idx,
        str: Fx::from_int(100),
        org: Fx::from_int(100),
        ent: if deployed && x.side == Side::Defender { DEF_ENT_START } else { 0 },
        ammo: Fx::from_int(it.ammo),
        next: None,
        step_el: 0,
        step_ticks: 0,
        step_min: Fx::ONE,
        path: Vec::new(),
        order: None,
        delay: 0,
        emplaced: true,
        setup_left: 0,
        mission: None,
        cool: 0,
        patrol: None,
        auto: deployed && sides[x.side as usize].commander != Commander::Manual,
        manual: false,
        alive: deployed,
        wait: 0,
        post: x.idx,
        fired_at: NEVER,
        hit_at: NEVER,
        fight_at: NEVER,
        retreat_at: NEVER,
        id_until: NOT_SEEN,
        reveal_until: NOT_SEEN,
        fpf_at: NEVER,
        lost: Fx::ZERO,
    }
}
