//! What a battle takes from outside: orders, aims, and who commands.

use crate::ai;
use crate::battle::Battle;
use crate::hex::dist;
use crate::orders::*;
use crate::path::{path_to, start_of};
use crate::replay::{Command, Input};
use crate::state::{Commander, Hex, Order, Phase};
use crate::types::Side;
use crate::units::{item, nation};

/// An order or aim names a hex that the map does not have. Unlike a `Reject`, no player can cause it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct OffMap(pub Hex);

impl Battle {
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
        if mode == Commander::Builtin {
            ai::assign(env, s, side);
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

    fn on_map(&self, i: Hex) -> Result<(), OffMap> {
        if (i as usize) < self.env.map.n() { Ok(()) } else { Err(OffMap(i)) }
    }
}
