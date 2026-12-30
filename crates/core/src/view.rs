//! What one side may be told of a battle (`battleView` and `recordEvents` in `src/api/fake/fog.ts`). Enemy units never
//! appear: a contact is a number and a hex, with the copy made when it was identified.

use crate::battle::{AiAct, AiOrder, AiReason, Battle, Env, Event, Out, UnitSetup};
use crate::canon::canon_enum;
use crate::coef::{ENT_LEVEL, SCORE_MEN, TICKS_PER_MIN};
use crate::decode::{state_enum, state_struct};
use crate::fx::Fx;
use crate::state::*;
use crate::types::{Nation, Objective, SIDES, Side, UnitItem, UnitKind, Wx, WxKind};
use crate::units::{item, men, nation};

/// Minutes for which a unit that fell back is shown as retreating.
const RETREATING_MIN: i32 = 10;

/// The place of a unit among those of its own side, as in `SideView::units`. A `UnitIx` would tell how many units the
/// enemy has.
pub type OwnIx = u16;

canon_enum! {
    pub enum Status {
        Ok = 0,
        Retreating = 1,
        Destroyed = 2,
    }
    pub enum AiKind {
        Move = 0,
        Attack = 1,
        Fire = 2,
        Patrol = 3,
        Stop = 4,
    }
}

state_enum! {
    pub enum OwnOrder {
        Hold = 0,
        Move { to: Hex } = 1,
        Attack { target: ContactNo } = 2,
        Fire { at: Hex } = 3,
    }

    /// Something a side took part in or saw. `unit` is always its own.
    pub enum SideEvent {
        Engagement { at: i32, idx: Hex, unit: OwnIx } = 0,
        Shelling { at: i32, idx: Hex, mine: bool } = 1,
        RetreatMine { at: i32, idx: Hex, unit: OwnIx } = 2,
        RetreatEnemy { at: i32, idx: Hex } = 3,
        Objective { at: i32, obj: u8, owner: Side } = 4,
    }
}

state_struct! {
    pub struct PatrolOut {
        pub to: Hex,
        pub returns_at: i32,
    }

    /// Times are minutes of the battle.
    pub struct OwnUnit {
        pub id: String,
        /// Index into the items of the side's nation.
        pub item: u8,
        pub name: String,
        pub kind: UnitKind,
        pub grp: String,
        /// Absent for a unit that has not been deployed.
        pub hex: Option<Hex>,
        pub men: i32,
        pub men_max: i32,
        pub morale: i32,
        /// In tenths of a round. Absent, like `ammo_max`, for a unit that uses none.
        pub ammo10: Option<i32>,
        pub ammo_max: Option<i32>,
        /// Level, 0 to 3.
        pub entrench: u8,
        pub status: Status,
        pub order: OwnOrder,
        /// Starts with the hex being entered.
        pub path: Vec<Hex>,
        pub next_hex_at: Option<i32>,
        pub manual: bool,
        /// Guns only.
        pub emplaced: Option<bool>,
        pub patrol: Option<PatrolOut>,
    }

    /// A contact as it was when last observed. While it is unidentified there is no more than its number and hex.
    pub struct ShownContact {
        pub no: ContactNo,
        pub idx: Hex,
        pub ident: Option<Ident>,
    }

    pub struct ShownGhost {
        pub idx: Hex,
        pub minute: i32,
    }

    pub struct Score {
        pub objectives: i32,
        pub enemy_losses: i32,
        /// `Nation::atk_points` of an attacker.
        pub bonus: i32,
    }

    pub struct SideView {
        pub minute: i32,
        pub wx: WxKind,
        pub temp: i32,
        pub night: bool,
        /// All units of the side, the routed ones too.
        pub units: Vec<OwnUnit>,
        /// Ascending.
        pub visible: Vec<Hex>,
        /// By hex, like the ghosts.
        pub contacts: Vec<ShownContact>,
        pub ghosts: Vec<ShownGhost>,
        /// The side's own, then the enemy's. The own one counts only the losses that the side saw.
        pub score: [Score; 2],
        /// The holder of each objective, in the order of the map.
        pub objectives: Vec<Side>,
    }

    /// An order that the built-in AI gave to a unit. The hex of an attack is the one it was aimed at.
    pub struct AiNote {
        pub minute: i32,
        pub unit: OwnIx,
        pub reason: AiReason,
        pub act: AiKind,
        pub hex: Option<Hex>,
    }

    #[derive(Default)]
    pub struct SideOut {
        pub events: Vec<SideEvent>,
        pub ai: Vec<AiNote>,
    }

    pub struct Tally {
        pub objectives: i32,
        pub enemy_losses: i32,
        pub bonus: i32,
        pub strength_lost: i32,
        /// Routed units, and those that were never deployed.
        pub units_destroyed: i32,
    }
}

impl Battle {
    /// What `side` may see now.
    pub fn view(&self, side: Side) -> SideView {
        self.view_with(side, &self.s.sight[side as usize])
    }

    /// The same with another `sight` of the enemy: a server that delays what it shows keeps its own (ADR 0001, #49).
    pub fn view_with(&self, side: Side, sight: &Sight) -> SideView {
        Known { sight, ..Known::of(&self.env, &self.s, side) }.view()
    }

    /// The unit behind a contact number of `side` and the hex where the side knows it to be, whatever became of it since.
    /// The unit is for the trusted server alone, to make the order out of: it must not get into a response. A number that
    /// is not in use gives `None`, for whatever reason.
    pub fn resolve(&self, side: Side, no: ContactNo) -> Option<(UnitIx, Hex)> {
        self.s.sight[side as usize].contacts.iter().find(|c| c.no == no).map(|c| (c.unit, c.idx))
    }

    /// The events that `side` was told of, and the orders of its built-in AI, since they were last taken.
    pub fn take_side(&mut self, side: Side) -> SideOut {
        std::mem::take(&mut self.out.sides[side as usize])
    }

    /// The real figures of both sides. They are public once the battle has ended, not before.
    pub fn tally(&self) -> [Tally; 2] {
        let s = &self.s;
        SIDES.map(|side| Tally {
            objectives: held(self.env.map.raw.objs, &s.obj_owner, side),
            enemy_losses: loss_points(s.sides[side.foe() as usize].lost),
            bonus: bonus(&self.env, s, side),
            strength_lost: s.sides[side as usize].lost.round() as i32,
            units_destroyed: s.units.iter().filter(|u| u.side == side && !u.alive).count() as i32,
        })
    }
}

/// The units of one side before the battle, `own` being that side's part of the setup. Nothing is known of the other side.
pub fn deploy_view(nation: &Nation, own: &[UnitSetup]) -> Vec<OwnUnit> {
    let unit = |u: &UnitSetup| {
        let it = &nation.items[u.item as usize];
        let ammo_max = (it.ammo > 0).then_some(it.ammo);
        OwnUnit {
            id: u.id.clone(),
            item: u.item,
            name: u.name.clone(),
            kind: it.t,
            grp: u.grp.clone(),
            hex: u.idx,
            men: it.men,
            men_max: it.men,
            morale: 100,
            ammo10: ammo_max.map(|x| x * 10),
            ammo_max,
            entrench: 0,
            status: Status::Ok,
            order: OwnOrder::Hold,
            path: Vec::new(),
            next_hex_at: None,
            manual: false,
            emplaced: (it.rng > 0).then_some(true),
            patrol: None,
        }
    };
    own.iter().map(unit).collect()
}

/// Tells both sides of the minute just played: the events and AI orders of `out` from these places on.
pub fn report(env: &Env, s: &State, out: &mut Out, events: usize, ai: usize) {
    for side in SIDES {
        let known = Known::of(env, s, side);
        let told = &mut out.sides[side as usize];
        told.events.extend(out.events[events..].iter().filter_map(|e| known.event(e)));
        told.ai.extend(out.ai[ai..].iter().filter_map(|o| known.note(o)));
    }
}

fn held(objs: &[Objective], owners: &[Side], side: Side) -> i32 {
    objs.iter().zip(owners).filter(|(_, owner)| **owner == side).map(|(o, _)| o.vp).sum()
}

fn bonus(env: &Env, s: &State, side: Side) -> i32 {
    if side == Side::Attacker { nation(env, s, side).atk_points } else { 0 }
}

fn loss_points(lost: Fx) -> i32 {
    (lost.raw() / (SCORE_MEN * Fx::ONE.raw())) as i32
}

/// The end of the minute that `ticks` reach into. In `i64`, so that no `i32` overflows.
fn minutes_up(ticks: i64) -> i32 {
    (ticks + TICKS_PER_MIN as i64 - 1).div_euclid(TICKS_PER_MIN as i64) as i32
}

/// What a side knows. All that it is told is made of this alone, so that no line of it can reach an enemy unit. Its own
/// units hold a few things that it does not know, like the losses of its shells by target; `unit` leaves them out.
struct Known<'a> {
    side: Side,
    minute: i32,
    t: i32,
    wx: &'a Wx,
    night: bool,
    units: Vec<(UnitIx, &'static UnitItem, &'a Unit)>,
    vis: &'a [bool],
    sight: &'a Sight,
    objs: &'static [Objective],
    owners: &'a [Side],
    lost: Fx,
    /// By side. The nations of both are public.
    bonus: [i32; 2],
}

impl<'a> Known<'a> {
    fn of(env: &Env, s: &'a State, side: Side) -> Known<'a> {
        let k = side as usize;
        let own = s.units.iter().enumerate().filter(|(_, u)| u.side == side);
        Known {
            side,
            minute: s.minute,
            t: s.t,
            wx: &s.wx,
            night: s.night,
            units: own.map(|(n, u)| (n as UnitIx, item(env, s, u), u)).collect(),
            vis: &s.vis[k],
            sight: &s.sight[k],
            objs: env.map.raw.objs,
            owners: &s.obj_owner,
            lost: s.sides[k].lost,
            bonus: SIDES.map(|side| bonus(env, s, side)),
        }
    }

    fn view(&self) -> SideView {
        let mut ghosts: Vec<_> =
            self.sight.ghosts.iter().map(|x| ShownGhost { idx: x.idx, minute: x.t / TICKS_PER_MIN }).collect();
        ghosts.sort_by_key(|x| x.idx);
        let contact = |c: &Contact| ShownContact { no: c.no, idx: c.idx, ident: c.ident.clone() };
        let score = |side: Side, lost| Score {
            objectives: held(self.objs, self.owners, side),
            enemy_losses: loss_points(lost),
            bonus: self.bonus[side as usize],
        };
        SideView {
            minute: self.minute,
            wx: self.wx.k,
            temp: self.wx.temp,
            night: self.night,
            units: self.units.iter().map(|(_, it, u)| self.unit(it, u)).collect(),
            visible: (0..).zip(self.vis).filter(|(_, seen)| **seen).map(|(i, _)| i).collect(),
            contacts: self.sight.contacts.iter().map(contact).collect(),
            ghosts,
            score: [score(self.side, self.sight.seen_loss), score(self.side.foe(), self.lost)],
            objectives: self.owners.to_vec(),
        }
    }

    fn unit(&self, it: &UnitItem, u: &Unit) -> OwnUnit {
        let uses_ammo = it.ammo > 0;
        OwnUnit {
            id: u.id.clone(),
            item: u.item,
            name: u.name.clone(),
            kind: it.t,
            grp: u.grp.clone(),
            hex: u.idx,
            men: men(it, u.str),
            men_max: it.men,
            morale: u.org.round() as i32,
            ammo10: uses_ammo.then(|| u.ammo.mul_int(10).round() as i32),
            ammo_max: uses_ammo.then_some(it.ammo),
            entrench: (u.ent / ENT_LEVEL).min(3) as u8,
            status: match u.alive {
                false => Status::Destroyed,
                true if self.t - u.retreat_at <= RETREATING_MIN * TICKS_PER_MIN => Status::Retreating,
                true => Status::Ok,
            },
            order: self.order(u),
            path: u.next.iter().chain(&u.path).copied().collect(),
            next_hex_at: u.next.map(|_| self.minute + minutes_up(u.step_ticks as i64 - u.step_el as i64)),
            manual: u.manual,
            emplaced: (it.rng > 0).then_some(u.emplaced),
            patrol: u.patrol.as_ref().map(|p| PatrolOut { to: p.idx, returns_at: minutes_up(p.eta as i64) }),
        }
    }

    /// An attack on what is no contact any more shows as holding, and so does final protective fire.
    fn order(&self, u: &Unit) -> OwnOrder {
        match (&u.order, &u.mission) {
            (Some(Order::Move { dest }), _) => OwnOrder::Move { to: *dest },
            (Some(Order::Attack { tid, .. }), _) => {
                let target = self.sight.contacts.iter().find(|c| c.unit == *tid);
                target.map_or(OwnOrder::Hold, |c| OwnOrder::Attack { target: c.no })
            }
            (None, Some(m)) if !m.fpf => OwnOrder::Fire { at: m.idx },
            (None, _) => OwnOrder::Hold,
        }
    }

    /// The place of `unit` among the side's units, if it is one of them.
    fn own(&self, unit: UnitIx) -> Option<OwnIx> {
        self.units.iter().position(|(n, ..)| *n == unit).map(|i| i as OwnIx)
    }

    /// Does the side see the hex, or stand on it? `vis` is from before the fighting of this minute.
    fn sees(&self, i: Hex) -> bool {
        self.vis[i as usize] || self.units.iter().any(|(_, _, u)| u.alive && u.idx == Some(i))
    }

    fn event(&self, e: &Event) -> Option<SideEvent> {
        let at = self.minute;
        match *e {
            Event::Assault { unit, target, idx } => {
                let unit = self.own(unit).or_else(|| self.own(target))?;
                Some(SideEvent::Engagement { at, idx, unit })
            }
            Event::Fire { unit, idx } => {
                let mine = self.own(unit).is_some();
                (mine || self.sees(idx)).then_some(SideEvent::Shelling { at, idx, mine })
            }
            Event::Retreat { unit, idx } => match self.own(unit) {
                Some(unit) => Some(SideEvent::RetreatMine { at, idx, unit }),
                None => self.sees(idx).then_some(SideEvent::RetreatEnemy { at, idx }),
            },
            Event::Capture { obj, side } => Some(SideEvent::Objective { at, obj, owner: side }),
        }
    }

    fn note(&self, o: &AiOrder) -> Option<AiNote> {
        let unit = self.own(o.unit)?;
        let (act, hex) = match o.act {
            AiAct::Move(to) => (AiKind::Move, Some(to)),
            // Where the side aims. The target itself may have left in the same minute.
            AiAct::Attack(_) => match self.units[unit as usize].2.order {
                Some(Order::Attack { toward, .. }) => (AiKind::Attack, Some(toward)),
                _ => (AiKind::Attack, None),
            },
            AiAct::Fire(at) => (AiKind::Fire, Some(at)),
            AiAct::Patrol(to) => (AiKind::Patrol, Some(to)),
            AiAct::Stop => (AiKind::Stop, None),
        };
        Some(AiNote { minute: o.minute, unit, reason: o.reason, act, hex })
    }
}
