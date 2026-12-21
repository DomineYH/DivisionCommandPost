//! The state of a battle. Declaration order is the byte order (ADR 0001, decision 4): a changed field, order or number
//! needs a new `save::STATE_FORMAT` and `save::RULE_VERSION`.
//!
//! Times are ticks of a quarter minute, entrenchment is in minutes, a pair indexed by `Side` is attacker then defender.

use crate::canon::{Canon, canon_enum};
use crate::decode::{Decode, DecodeError, Reader, state_enum, state_struct};
use crate::fx::Fx;
use crate::rng::Rng;
use crate::types::{NationId, Side, UnitKind, Wx};
use std::collections::BTreeMap;

/// Index into `State::units`. The TypeScript engine's `n` is one more.
pub type UnitIx = u16;
/// `r * cols + q`.
pub type Hex = u16;
/// The number under which a side knows a contact, from 1.
pub type ContactNo = u32;

canon_enum! {
    pub enum Phase {
        Run = 0,
        End = 1,
    }
    pub enum Commander {
        Manual = 0,
        Builtin = 1,
        External = 2,
    }
}

state_enum! {
    pub enum Order {
        Move { dest: Hex } = 0,
        /// `toward` is where the ordering side knows the target to be. `on` once the assault has begun; `ai` if the
        /// built-in AI gave the order.
        Attack { tid: UnitIx, since: i32, on: bool, toward: Hex, ai: bool } = 1,
    }
}

state_struct! {
    /// A fire mission. `delay` and `left` are minutes, `men` the losses it caused, `hit` those losses by unit.
    pub struct Mission {
        pub idx: Hex,
        pub delay: i32,
        pub left: i32,
        pub started: bool,
        /// Final protective fire.
        pub fpf: bool,
        pub men: Fx,
        pub obs: bool,
        pub hit: BTreeMap<UnitIx, Fx>,
    }

    pub struct Patrol {
        pub idx: Hex,
        pub from: Hex,
        pub t0: i32,
        pub eta: i32,
    }

    /// What identification tells: branch, approximate men, entrenched, moving.
    pub struct Ident {
        pub br: UnitKind,
        pub ap: i32,
        pub en: bool,
        pub mv: bool,
    }

    /// A contact as it was when last observed. `ident` is absent while the contact is unidentified.
    pub struct Mem {
        pub idx: Hex,
        pub t: i32,
        pub ident: Option<Ident>,
    }

    /// Where and when a lost contact was last seen.
    pub struct Ghost {
        pub idx: Hex,
        pub t: i32,
    }

    /// A contact as its side is shown it: the ledger entry of that time under a number. `unit` is not for the side.
    pub struct Contact {
        pub unit: UnitIx,
        pub no: ContactNo,
        pub idx: Hex,
        pub ident: Option<Ident>,
    }

    /// What a side has been shown of the enemy.
    #[derive(Default)]
    pub struct Sight {
        /// By hex. Contacts of one hex keep the order of `mem`.
        pub contacts: Vec<Contact>,
        /// Numbers given out so far.
        pub issued: u32,
        /// Contacts no longer shown, where and when they last were. Not `State::ghosts`, which the built-in AI reads: those
        /// are made in the middle of a minute, also of a contact that is found again before its end.
        pub ghosts: Vec<Ghost>,
        /// Men lost by enemy units while this side observed them.
        pub seen_loss: Fx,
    }

    pub struct SideState {
        pub nation: NationId,
        pub commander: Commander,
        /// Men lost, and enemy units routed.
        pub lost: Fx,
        pub kills: i32,
    }

    pub struct Unit {
        pub id: String,
        pub side: Side,
        /// Index into the items of the side's nation.
        pub item: u8,
        pub name: String,
        pub grp: String,
        /// Absent for a unit that could not be deployed. It is not alive, and keeps its place in the numbering.
        pub idx: Option<Hex>,
        /// Strength and organization, 0 to 100.
        pub str: Fx,
        pub org: Fx,
        /// Entrenchment, 0 to 540 minutes.
        pub ent: i32,
        pub ammo: Fx,
        /// The hex being entered, the ticks spent and needed, and the minutes needed. Without a step: 0, 0 and 1.
        pub next: Option<Hex>,
        pub step_el: i32,
        pub step_ticks: i32,
        /// A record only: `step_ticks` decides the arrival.
        pub step_min: Fx,
        pub path: Vec<Hex>,
        pub order: Option<Order>,
        /// Ticks until the unit has limbered up.
        pub delay: i32,
        pub emplaced: bool,
        pub setup_left: i32,
        pub mission: Option<Mission>,
        pub cool: i32,
        pub patrol: Option<Patrol>,
        /// Fires on its own.
        pub auto: bool,
        /// Commanded by the player although the side is not.
        pub manual: bool,
        pub alive: bool,
        pub wait: i32,
        pub post: Option<Hex>,
        pub fired_at: i32,
        pub hit_at: i32,
        pub fight_at: i32,
        pub retreat_at: i32,
        pub id_until: i32,
        pub reveal_until: i32,
        pub fpf_at: i32,
        /// Men lost, counted into the side's losses at the same moment.
        pub lost: Fx,
    }

    pub struct State {
        pub t: i32,
        pub minute: i32,
        pub rng: Rng,
        pub phase: Phase,
        pub units: Vec<Unit>,
        pub obj_owner: Vec<Side>,
        pub weather: Vec<Wx>,
        pub wx: Wx,
        pub hour: u8,
        pub night: bool,
        pub sides: [SideState; 2],
        /// By unit: 0 not observed, 1 observed, 2 identified.
        pub seen: [Vec<u8>; 2],
        /// The contacts observed now. Their order decides the order of the ghosts.
        pub mem: [OrdMap<UnitIx, Mem>; 2],
        pub ghosts: [Vec<Ghost>; 2],
        /// By hex.
        pub vis: [Vec<bool>; 2],
        /// By unit.
        pub ai_tgt: [Vec<Option<Hex>>; 2],
        /// Written at the end of `Battle::new` and of every minute played, and at no other time.
        pub sight: [Sight; 2],
    }
}

/// A map that keeps the order of insertion, like the JavaScript `Map`: setting a present key leaves it in its place.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct OrdMap<K, V>(Vec<(K, V)>);

impl<K, V> Default for OrdMap<K, V> {
    fn default() -> Self {
        OrdMap(Vec::new())
    }
}

impl<K: PartialEq, V> OrdMap<K, V> {
    pub fn get(&self, k: &K) -> Option<&V> {
        self.0.iter().find(|(key, _)| key == k).map(|(_, v)| v)
    }
    pub fn set(&mut self, k: K, v: V) {
        match self.0.iter_mut().find(|(key, _)| *key == k) {
            Some(entry) => entry.1 = v,
            None => self.0.push((k, v)),
        }
    }
    pub fn retain(&mut self, keep: impl FnMut(&(K, V)) -> bool) {
        self.0.retain(keep);
    }
    pub fn iter(&self) -> impl Iterator<Item = &(K, V)> {
        self.0.iter()
    }
}

impl<K: Canon, V: Canon> Canon for OrdMap<K, V> {
    fn put(&self, out: &mut Vec<u8>) {
        self.0.put(out);
    }
}

impl<K: Decode + PartialEq, V: Decode> Decode for OrdMap<K, V> {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        let mut map = OrdMap::default();
        for (k, v) in Vec::<(K, V)>::read(r)? {
            if map.get(&k).is_some() {
                return Err(DecodeError::Keys);
            }
            map.set(k, v);
        }
        Ok(map)
    }
}
