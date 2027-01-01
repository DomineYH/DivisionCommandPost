//! A battle that a server runs, with what it has shown each side of the enemy. Between two refreshes a side is shown its
//! own units as they are and the enemy as of the last refresh, and its contact numbers mean what they meant then.

use crate::names::*;
use rules_core::battle::{AiAct, AiOrder, Battle, EndReason, Reject};
use rules_core::data::SHIPPED;
use rules_core::patrol_range;
use rules_core::replay::{Command, Input, TimedInput};
use rules_core::sight;
use rules_core::state::{Hex, Order, Sight, Unit};
use rules_core::types::{SIDES, Side};
use rules_core::units::moving;
use rules_core::view::{AiKind, SideEvent, Tally};
use rules_replay::{COMMANDERS, ParseError};
use serde_json::{Value, json};

/// What a side was shown at its last refresh, at tick `t`. Neither in the state of the battle nor in its hash.
#[derive(Default)]
struct Shown {
    sight: Sight,
    t: i32,
}

pub struct Live {
    b: Battle,
    cols: i32,
    /// Game minute of the first dusk.
    sunset: i32,
    shown: [Shown; 2],
    /// What has happened since it was last taken, ready to go out.
    events: [Vec<Value>; 2],
    ai: Vec<Value>,
    log: Vec<TimedInput>,
}

/// The attacks that a side's commander ordered: its unit, the contact that the order named.
type Links = Vec<(String, String)>;

fn parse_links(links: &str) -> Result<Links, Fail> {
    serde_json::from_str(links).map_err(|_| "links")
}

/// An empty list crosses as an empty string. Most minutes have nothing to tell.
fn list(rows: Vec<Value>) -> String {
    if rows.is_empty() { String::new() } else { Value::from(rows).to_string() }
}

impl Live {
    /// `setup` has the `mapId`, `seed`, `sides` and `commanders` of a replay.
    pub fn new(setup: &str) -> Result<Live, Fail> {
        let v: Value = serde_json::from_str(setup).map_err(|_| "json")?;
        let setup = rules_replay::setup(SHIPPED, &v).map_err(|e| code(&e))?;
        let b = Battle::new(SHIPPED, &setup).map_err(|_| "setup")?;
        let scn = &SHIPPED.scenarios[setup.map as usize];
        Ok(Live {
            cols: b.map().raw.cols,
            sunset: (scn.nf as i32 - scn.start as i32).rem_euclid(24) * 60,
            b,
            shown: Default::default(),
            events: Default::default(),
            ai: Vec::new(),
            log: Vec::new(),
        })
    }

    /// A battle that `state` saved, going on with nothing told yet.
    pub fn resume(map: &str, state: &[u8]) -> Result<Live, Fail> {
        let map = find(&rules_replay::MAPS, map, "map")?;
        let b = Battle::restore(SHIPPED, map, state).map_err(|_| "state")?;
        let scn = &SHIPPED.scenarios[map as usize];
        let shown = SIDES.map(|side| Shown { sight: b.state().sight[side as usize].clone(), t: b.state().t });
        Ok(Live {
            cols: b.map().raw.cols,
            sunset: (scn.nf as i32 - scn.start as i32).rem_euclid(24) * 60,
            b,
            shown,
            events: Default::default(),
            ai: Vec::new(),
            log: Vec::new(),
        })
    }

    pub fn save(&self) -> Vec<u8> {
        self.b.save()
    }

    pub fn minute(&self) -> i32 {
        self.b.minute()
    }

    pub fn step(&mut self) {
        self.b.step();
        // The raw events and each side's AI notes are not used here. They would pile up.
        self.b.take_events();
        for side in SIDES {
            for e in self.b.take_side(side).events {
                let e = self.event(side, &e);
                self.events[side as usize].push(e);
            }
        }
        for o in self.b.take_ai_orders() {
            let o = self.ai_order(&o);
            self.ai.push(o);
        }
    }

    /// Why the battle is over, or an empty string.
    pub fn ended(&self) -> &'static str {
        match self.b.ended() {
            None => "",
            Some(EndReason::Time) => "time",
            Some(EndReason::Annihilation) => "annihilation",
        }
    }

    /// Why the order would be refused (`CommandRejectReason`), or an empty string. Changes nothing.
    pub fn check(&self, side: &str, unit: &str, order: &str) -> Result<&'static str, Fail> {
        Ok(self.judge(parse_side(side)?, unit, order)?.err().unwrap_or(""))
    }

    /// Gives the order if `check` has nothing against it.
    pub fn apply(&mut self, side: &str, unit: &str, order: &str) -> Result<&'static str, Fail> {
        let side = parse_side(side)?;
        match self.judge(side, unit, order)? {
            Err(reason) => Ok(reason),
            Ok(cmd) => {
                self.feed(Input::Order { side, unit: unit.into(), cmd })?;
                Ok("")
            }
        }
    }

    /// The order, or the reason against it, in the order of `EngineSim.check` (`src/api/fake/engineSim.ts`).
    fn judge(&self, side: Side, unit: &str, order: &str) -> Result<Result<Command, &'static str>, Fail> {
        let order: Value = serde_json::from_str(order).map_err(|_| "json")?;
        let Some(u) = self.b.unit_ix(unit).filter(|&u| self.unit(u).side == side) else { return Ok(Err("not_your_unit")) };
        if !self.unit(u).alive || self.b.ended().is_some() {
            return Ok(Err("unit_gone"));
        }
        let cmd = match rules_replay::command(self.b.map().raw, &order, &order) {
            Ok(cmd) => cmd,
            Err(ParseError::OffMap { .. } | ParseError::Field("q" | "r")) => return Ok(Err("bad_hex")),
            Err(_) => return Err("order"),
        };
        let why = self.b.check(side, unit, &cmd).map_err(|_| "order")?;
        Ok(match why {
            None => Ok(cmd),
            Some(why) => Err(match why {
                Reject::UnknownUnit => "target_not_visible",
                Reject::NotOwn => "not_your_unit",
                Reject::Dead => "unit_gone",
                Reject::NoPath => "unreachable",
                Reject::CannotAttack | Reject::NotArtillery => "wrong_branch",
                Reject::Moving | Reject::Emplacing => "not_emplaced",
                Reject::NoAmmo => "no_ammo",
                Reject::OutOfRange | Reject::TooClose => "out_of_range",
                Reject::PatrolUnavailable if patrol_range(self.b.item(u)) == 0 => "wrong_branch",
                Reject::PatrolUnavailable if self.unit(u).patrol.is_some() => "patrol_out",
                Reject::PatrolUnavailable if cmd.hex() == self.unit(u).idx => "bad_hex",
                Reject::PatrolUnavailable => "out_of_range",
            }),
        })
    }

    /// Whether the unit is one of the side's, alive or not.
    pub fn owns(&self, side: &str, unit: &str) -> bool {
        parse_side(side).is_ok_and(|side| self.b.unit_ix(unit).is_some_and(|u| self.unit(u).side == side))
    }

    /// Whether the unit is out of the hands of its side's AI.
    pub fn is_manual(&self, unit: &str) -> bool {
        self.b.unit_ix(unit).is_some_and(|u| self.unit(u).manual)
    }

    pub fn set_commander(&mut self, side: &str, mode: &str) -> Result<(), Fail> {
        let (side, mode) = (parse_side(side)?, find(&COMMANDERS, mode, "commander")?);
        self.feed(Input::Commander { side, mode })
    }

    pub fn set_manual(&mut self, unit: &str, on: bool) -> Result<(), Fail> {
        self.b.unit_ix(unit).ok_or("unit")?;
        self.feed(Input::Manual { unit: unit.into(), on })
    }

    fn feed(&mut self, input: Input) -> Result<(), Fail> {
        self.b.feed(&input).map_err(|_| "hex")?;
        self.log.push(TimedInput { at: self.minute(), input });
        Ok(())
    }

    /// Shows the side the enemy as it knows it now, then aims the attacks of `links`, in their order, at where their
    /// contacts are shown. `cut` are the units whose contact is gone, `aimed` the aims that changed; an empty string
    /// stands for neither.
    pub fn refresh(&mut self, side: &str, links: &str) -> Result<String, Fail> {
        let (side, links) = (parse_side(side)?, parse_links(links)?);
        let (k, s) = (side as usize, self.b.state());
        let shown = &mut self.shown[k];
        sight::refresh(&mut shown.sight, sight::observed(s, side), &s.vis[k], shown.t, s.t);
        shown.sight.seen_loss = s.sight[k].seen_loss;
        shown.t = s.t;

        let (mut cut, mut aimed) = (Vec::new(), Vec::new());
        for (unit, contact) in links {
            let toward = self.known(side, &contact).map(|(_, i)| i);
            if self.b.aim(&unit, toward).map_err(|_| "hex")? {
                aimed.push(json!({ "unitId": unit, "toward": toward.map(|i| hex(self.cols, i)) }));
                self.log.push(TimedInput { at: self.minute(), input: Input::Aim { unit: unit.clone(), toward } });
            }
            if toward.is_none() {
                cut.push(unit);
            }
        }
        if cut.is_empty() && aimed.is_empty() {
            return Ok(String::new());
        }
        Ok(json!({ "cut": cut, "aimed": aimed }).to_string())
    }

    /// `SideView` of `src/api/fake/sim.ts`, its units as `own_unit` makes them. An attack shows the contact that `links` has
    /// for the unit, and as holding without one.
    pub fn view(&self, side: &str, links: &str) -> Result<String, Fail> {
        let (side, links) = (parse_side(side)?, parse_links(links)?);
        let (cols, shown) = (self.cols, &self.shown[side as usize]);
        let v = self.b.view_with(side, &shown.sight);
        let units = self.own(side).zip(&v.units).map(|(now, u)| {
            let order = match now.order {
                Some(Order::Attack { .. }) => match links.iter().find(|(unit, _)| *unit == u.id) {
                    Some((_, contact)) => json!({ "type": "attack", "target": contact }),
                    None => json!({ "type": "hold" }),
                },
                _ => own_order(cols, &u.order),
            };
            own_unit(cols, self.b.nation(side), u, order)
        });
        let view = json!({
            "gameTime": v.minute,
            "myUnits": units.collect::<Value>(),
            "mapWidth": cols,
            "visibleHexes": v.visible,
            "contacts": v.contacts.iter().map(|c| contact(cols, c)).collect::<Value>(),
            "ghosts": v.ghosts.iter().map(|x| ghost(cols, x)).collect::<Value>(),
            "asOf": shown.t / rules_core::coef::TICKS_PER_MIN,
            "score": { "mine": score(&v.score[0]), "enemy": score(&v.score[1]) },
            "objectives": objectives(&v),
            "weather": weather(&v),
            "night": v.night,
            "sunsetAt": self.sunset,
        });
        Ok(view.to_string())
    }

    /// The events that the side was told of since it last took them.
    pub fn take_events(&mut self, side: &str) -> Result<String, Fail> {
        Ok(list(std::mem::take(&mut self.events[parse_side(side)? as usize])))
    }

    /// The orders of the built-in AI of both sides since they were last taken. For the server alone.
    pub fn take_ai_orders(&mut self) -> String {
        list(std::mem::take(&mut self.ai))
    }

    /// The enemy unit behind a contact that the side is shown, and the hex where it is shown. For the server alone. An empty
    /// string for every other number, whatever the reason.
    pub fn resolve(&self, side: &str, contact: &str) -> Result<String, Fail> {
        let found = self.known(parse_side(side)?, contact);
        Ok(found.map_or(String::new(), |(u, i)| json!({ "unitId": self.unit(u).id, "hex": hex(self.cols, i) }).to_string()))
    }

    fn known(&self, side: Side, contact: &str) -> Option<(u16, Hex)> {
        let contacts = &self.shown[side as usize].sight.contacts;
        contacts.iter().find(|c| format!("c{}", c.no) == contact).map(|c| (c.unit, c.idx))
    }

    /// `AllView` of `src/api/fake/sim.ts`: everything, as it is. For the server alone.
    pub fn all(&self) -> Result<String, Fail> {
        let cols = self.cols;
        let units = SIDES.into_iter().flat_map(|side| {
            let shown = self.b.view(side).units;
            self.own(side).zip(shown).map(move |(now, u)| {
                let order = match now.order {
                    Some(Order::Attack { tid, toward, .. }) => {
                        json!({ "type": "attack", "target": self.unit(tid).id, "toward": hex(cols, toward) })
                    }
                    _ => own_order(cols, &u.order),
                };
                let mut unit = own_unit(cols, self.b.nation(side), &u, order);
                unit["side"] = side_name(side).into();
                unit["moving"] = moving(now).into();
                unit["lost"] = narrow(now.lost.round())?.into();
                Ok(unit)
            })
        });
        let units = units.collect::<Result<Vec<Value>, Fail>>()?;
        let [attacker, defender] = self.b.tally();
        let losses = |x: &Tally| json!({ "strengthLost": x.strength_lost, "unitsDestroyed": x.units_destroyed });
        let all = json!({
            "units": units,
            "score": { "attacker": tally_score(&attacker), "defender": tally_score(&defender) },
            "losses": { "attacker": losses(&attacker), "defender": losses(&defender) },
        });
        Ok(all.to_string())
    }

    /// Everything given to the battle from outside: the `inputs` of a replay.
    pub fn inputs(&self) -> String {
        let (mut at, mut order) = (-1, 0);
        let rows = self.log.iter().map(|x| {
            order = if x.at == at { order + 1 } else { 0 };
            at = x.at;
            let mut row = self.input(&x.input);
            row["at"] = at.into();
            row["order"] = order.into();
            row
        });
        rows.collect::<Value>().to_string()
    }

    pub fn hash(&self) -> String {
        self.b.hash()
    }

    fn unit(&self, u: u16) -> &Unit {
        &self.b.state().units[u as usize]
    }

    fn own(&self, side: Side) -> impl Iterator<Item = &Unit> {
        self.b.state().units.iter().filter(move |u| u.side == side)
    }

    fn event(&self, side: Side, e: &SideEvent) -> Value {
        let own = |unit: u16| self.own(side).nth(unit as usize).map(|u| u.id.as_str());
        let at = |i| hex(self.cols, i);
        match *e {
            SideEvent::Engagement { at: t, idx, unit } => {
                json!({ "at": t, "kind": "engagement", "hex": at(idx), "unitId": own(unit) })
            }
            SideEvent::Shelling { at: t, idx, mine } => {
                json!({ "at": t, "kind": "shelling", "hex": at(idx), "by": if mine { "mine" } else { "enemy" } })
            }
            SideEvent::RetreatMine { at: t, idx, unit } => {
                json!({ "at": t, "kind": "retreat", "hex": at(idx), "who": "mine", "unitId": own(unit) })
            }
            SideEvent::RetreatEnemy { at: t, idx } => json!({ "at": t, "kind": "retreat", "hex": at(idx), "who": "enemy" }),
            SideEvent::Objective { at: t, obj, owner } => {
                json!({ "at": t, "kind": "objective", "objectiveId": objective_id(obj as usize), "owner": side_name(owner) })
            }
        }
    }

    /// The hex of an attack is where its side aims, which it knows. The target may already have moved on.
    fn ai_order(&self, o: &AiOrder) -> Value {
        let u = self.unit(o.unit);
        let (act, at, target) = match o.act {
            AiAct::Move(to) => (AiKind::Move, Some(to), None),
            AiAct::Attack(target) => match u.order {
                Some(Order::Attack { toward, .. }) => (AiKind::Attack, Some(toward), Some(target)),
                _ => (AiKind::Attack, None, Some(target)),
            },
            AiAct::Fire(at) => (AiKind::Fire, Some(at), None),
            AiAct::Patrol(to) => (AiKind::Patrol, Some(to), None),
            AiAct::Stop => (AiKind::Stop, None, None),
        };
        let mut order = json!({
            "at": o.minute,
            "side": side_name(u.side),
            "unitId": u.id,
            "command": ai_command(act),
            "hex": at.map(|i| hex(self.cols, i)),
            "reason": ai_reason(o.reason),
        });
        if let Some(target) = target {
            order["target"] = self.unit(target).id.as_str().into();
        }
        order
    }

    fn input(&self, input: &Input) -> Value {
        let at = |i: &Hex| hex(self.cols, *i);
        match input {
            Input::Order { side, unit, cmd } => {
                let command = match cmd {
                    Command::Move { to } => json!({ "type": "move", "to": at(to) }),
                    Command::Attack { target, .. } => json!({ "type": "attack", "target": target }),
                    Command::Fire { to } => json!({ "type": "fire", "at": at(to) }),
                    Command::Patrol { to } => json!({ "type": "patrol", "to": at(to) }),
                    Command::Stop => json!({ "type": "stop" }),
                };
                let mut row = json!({ "kind": "order", "side": side_name(*side), "unitId": unit, "command": command });
                if let Command::Attack { toward, .. } = cmd {
                    row["toward"] = at(toward);
                }
                row
            }
            Input::Aim { unit, toward } => json!({ "kind": "aim", "unitId": unit, "toward": toward.as_ref().map(at) }),
            Input::Commander { side, mode } => {
                json!({ "kind": "commander", "side": side_name(*side), "mode": commander_name(*mode) })
            }
            Input::Manual { unit, on } => json!({ "kind": "manual", "unitIds": [unit], "manual": on }),
        }
    }
}
