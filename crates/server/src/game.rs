//! A match as one request has it in hand: brought up to now, then changed. No database and no clock in here
//! (ADR 0002, decisions 3-5).
use crate::ask::{Change, Command, CommandId, Control, Deploy, Loadout, Order, Speed, Units};
use crate::db::{DbError, kind};
use crate::{FORBIDDEN, INVALID, Refusal};
use axum::http::StatusCode;
use rules_core::coef::DUR_MIN;
use rules_core::data::SHIPPED;
use rules_core::types::{SIDES, Side};
use rules_json::data;
use rules_json::live::Live;
use rules_json::names::{api_unit, battle_unit, side_name};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::sync::LazyLock;

pub const MATCH_ENDED: Refusal = Refusal(StatusCode::CONFLICT, "match_ended", None);
const WRONG_PHASE: Refusal = Refusal(StatusCode::CONFLICT, "wrong_phase", None);
const NOT_YOUR_TURN: Refusal = Refusal(StatusCode::CONFLICT, "not_your_turn", None);

/// How many commands a match takes (ADR 0002, decision 9): its replay has to fit into one answer.
const MOST_COMMANDS: i32 = 10_000;
const DEPLOY_MS: i64 = 300_000;
/// What the built-in AI plays.
const AI_FACTION: &str = "kpa";

/// The rules and the data of this build.
static VERSIONS: LazyLock<[String; 2]> = LazyLock::new(|| {
    [rules_core::save::RULE_VERSION.into(), rules_replay::data_version(SHIPPED)]
});

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Phase {
    Loadout,
    Deploy,
    Battle,
    Ended,
}

pub const PHASES: [(&str, Phase); 4] =
    [("loadout", Phase::Loadout), ("deploy", Phase::Deploy), ("battle", Phase::Battle), ("ended", Phase::Ended)];

/// The attacks that a side's commander ordered, a unit and a contact, in the order in which they are aimed again.
pub type Links = Vec<(String, String)>;

/// How a match ended in this request.
pub struct End {
    pub reason: &'static str,
    pub by: Option<Side>,
    pub at: i64,
    /// Of the battle at its end. A void match has none.
    pub hash: Option<String>,
}

/// The columns of `matches` and what else the request has read. Times are in milliseconds since 1970.
pub struct Game {
    pub id: String,
    pub side: Side,
    pub now: i64,
    pub map: String,
    pub credits: i32,
    pub seed: i64,
    pub versions: Option<[String; 2]>,
    pub phase: Phase,
    pub setup: Value,
    pub modes: Value,
    /// Whose turn it is to deploy, and since when.
    pub turn: Option<(Side, i64)>,
    pub anchor: Option<i64>,
    pub milli: i32,
    pub speed: i32,
    pub paused: bool,
    pub minute: i32,
    pub links: [Links; 2],
    pub rev: i32,
    pub live: Option<Live>,
    /// Commands so far, and the reasons of the ones the request names that were answered before: null if accepted.
    pub count: i32,
    pub known: Map<String, Value>,
    /// The player's events after the cursor of the request, and the number of the last one saved.
    pub told: Vec<Value>,
    pub last_event: i32,
    /// `MatchResult` without the ranks, unless the match goes on or is void.
    pub result: Option<Value>,

    // What this request adds.
    pub changed: bool,
    pub new_setup: bool,
    pub orders: Vec<Value>,
    pub events: Vec<Value>,
    pub receipts: Vec<Value>,
    /// Commands of the request, and how many of them were not taken.
    pub asked: [u32; 2],
    pub end: Option<End>,
}

fn parse(text: &str) -> Value {
    serde_json::from_str(text).expect("the core writes JSON")
}

/// What the core gives as a list, empty for the empty string.
fn list(text: &str) -> Vec<Value> {
    if text.is_empty() { Vec::new() } else { serde_json::from_str(text).expect("the core writes a list") }
}

fn other(side: Side) -> Side {
    if side == Side::Attacker { Side::Defender } else { Side::Attacker }
}

/// The index of a type among the items of its nation.
fn item(faction: &str, id: &str) -> Option<usize> {
    let items = data::nation(faction).ok()?.items;
    items.iter().position(|it| id == format!("{faction}-{}", it.id))
}

/// `LoadoutLine[]` for counts in the order of the nation's items.
fn lines(faction: &str, picks: &[u8]) -> Value {
    let items = data::nation(faction).expect("a known nation").items;
    let bought = items.iter().zip(picks).filter(|(_, n)| **n > 0);
    bought.map(|(it, n)| json!({ "typeId": format!("{faction}-{}", it.id), "count": n })).collect()
}

/// By the difference of the points, with what it is worth in the standings (`src/api/fake/result.ts`).
fn verdict(diff: i64) -> (&'static str, i32) {
    match diff {
        7.. => ("decisive_win", 3),
        2.. => ("win", 3),
        -1.. => ("draw", 1),
        -6.. => ("loss", 0),
        _ => ("decisive_loss", 0),
    }
}

/// Shows a side the enemy of this minute and drops the attacks whose contact is gone.
fn refresh(live: &mut Live, side: Side, links: &mut Links) {
    let told = live.refresh(side_name(side), &json!(links).to_string()).expect("the links are of this battle");
    if !told.is_empty() {
        let cut = parse(&told)["cut"].take();
        links.retain(|(unit, _)| !cut.as_array().is_some_and(|cut| cut.iter().any(|x| x == unit)));
    }
}

/// An order of the built-in AI as `match_orders` has it. The target of an attack is the enemy unit itself.
fn ai_order(o: Value) -> Value {
    let command = match o["command"].as_str() {
        Some("attack") => json!({ "type": "attack", "target": o["target"] }),
        Some("fire") => json!({ "type": "fire", "at": o["hex"] }),
        Some("stop") => json!({ "type": "stop" }),
        _ => json!({ "type": o["command"], "to": o["hex"] }),
    };
    json!({ "at": o["at"], "side": o["side"], "unitId": o["unitId"], "issuer": "builtin_ai", "command": command,
        "hex": o["hex"], "reason": o["reason"] })
}

impl Game {
    /// Whether the units were made under the rules and the data of this build, or not yet.
    pub fn of_this_build(&self) -> bool {
        self.versions.as_ref().is_none_or(|v| *v == *VERSIONS)
    }

    /// Makes the battle again when its saved state cannot be read.
    pub fn rebuild(&mut self, record: &Value) -> Result<(), DbError> {
        let b = rules_replay::battle(SHIPPED, record, self.minute).ok_or(kind("record"))?;
        self.live = Some(Live::resume(&self.map, &b.save()).map_err(kind)?);
        Ok(())
    }

    /// Everything that has happened by itself up to now.
    pub fn catch_up(&mut self) {
        if self.phase == Phase::Ended {
            return;
        }
        if !self.of_this_build() {
            return self.finish("void", None, self.now);
        }
        while self.phase == Phase::Deploy
            && let Some((_, since)) = self.turn
            && since + DEPLOY_MS <= self.now
        {
            self.pass_turn(since + DEPLOY_MS);
        }
        if self.phase == Phase::Battle {
            self.run();
        }
    }

    /// The game time in thousandths of a minute. It never falls behind what is saved.
    fn game_time(&self) -> i64 {
        let passed = if self.paused { 0 } else { self.anchor.map_or(0, |at| (self.now - at).max(0)) };
        (self.milli as i64 + passed * self.speed as i64).max(self.minute as i64 * 1000)
    }

    fn run(&mut self) {
        let goal = (self.game_time() / 1000).min(DUR_MIN.into()) as i32;
        let live = self.live.as_mut().expect("a battle under way has its state");
        while live.minute() < goal && live.ended().is_empty() {
            live.step();
            for side in SIDES {
                refresh(live, side, &mut self.links[side as usize]);
            }
        }
        if live.minute() == self.minute {
            return;
        }
        (self.minute, self.changed) = (live.minute(), true);
        self.orders.extend(list(&live.take_ai_orders()).into_iter().map(ai_order));
        // The built-in AI reads no events, so those of its side are not kept.
        self.events.extend(list(&live.take_events(side_name(self.side)).expect("a side")));
        let why = live.ended();
        if !why.is_empty() {
            let left = self.minute as i64 * 1000 - self.milli as i64;
            let took = (left + self.speed as i64 - 1) / self.speed as i64;
            self.finish(why, None, self.anchor.map_or(self.now, |at| at + took));
        }
    }

    fn finish(&mut self, reason: &'static str, by: Option<Side>, at: i64) {
        let hash = match &self.live {
            Some(live) if reason != "void" => {
                self.result = Some(self.score(live, reason, by));
                Some(live.hash())
            }
            _ => None,
        };
        self.end = Some(End { reason, by, at, hash });
        (self.phase, self.turn, self.changed) = (Phase::Ended, None, true);
    }

    /// `MatchResult` without the ranks.
    fn score(&self, live: &Live, reason: &str, by: Option<Side>) -> Value {
        let all = parse(&live.all().expect("the numbers fit"));
        let [mine, enemy] = [self.side, other(self.side)].map(side_name);
        let total = |side: &str| -> i64 { all["score"][side].as_object().unwrap().values().filter_map(Value::as_i64).sum() };
        let (verdict, points) = match by {
            Some(side) if side == self.side => ("loss", 0),
            Some(_) => ("win", 3),
            None => verdict(total(mine) - total(enemy)),
        };
        json!({
            "verdict": verdict,
            "endReason": reason,
            "voidReason": null,
            "score": { "mine": all["score"][mine], "enemy": all["score"][enemy] },
            "losses": { "mine": all["losses"][mine], "enemy": all["losses"][enemy] },
            "standing": { "board": "vs_builtin", "pointsGained": points, "counted": true },
        })
    }

    fn in_phase(&self, phase: Phase) -> Result<(), Refusal> {
        match self.phase {
            Phase::Ended if phase != Phase::Ended => Err(MATCH_ENDED),
            now if now != phase => Err(WRONG_PHASE),
            _ => Ok(()),
        }
    }

    /// `as` is for someone who has both sides, which nobody has in a solo match.
    pub fn one_side(side: &Option<String>) -> Result<(), Refusal> {
        if side.is_some() { Err(FORBIDDEN) } else { Ok(()) }
    }

    /// Takes the player's loadout, buys that of the built-in AI and goes on to the deployment. The checks and their order
    /// are those of `src/api/fake/rooms.ts`.
    pub fn loadout(&mut self, req: Loadout) -> Result<(), Refusal> {
        let bad = |detail| Refusal(StatusCode::BAD_REQUEST, "invalid_loadout", Some(detail));
        Game::one_side(&req.r#as)?;
        self.in_phase(Phase::Loadout)?;
        let items = data::nation(&req.faction).map_err(|_| INVALID)?.items;
        let mut counts: BTreeMap<usize, i64> = BTreeMap::new();
        for line in &req.units {
            if line.count < 1 {
                return Err(INVALID);
            }
            let n = counts.entry(item(&req.faction, &line.id).ok_or(bad("unknown_unit"))?).or_default();
            *n = n.saturating_add(line.count);
        }
        if !counts.keys().any(|&i| items[i].id == "reg") {
            return Err(bad("no_infantry"));
        }
        let mut picks = vec![0; items.len()];
        for (&i, &n) in &counts {
            picks[i] = u8::try_from(n).ok().filter(|&n| n <= items[i].max).ok_or(bad("cap_exceeded"))?;
        }
        let cost: i32 = items.iter().zip(&picks).map(|(it, &n)| it.cost * n as i32).sum();
        if cost > self.credits(&req.faction, self.side) {
            return Err(bad("credit_exceeded"));
        }
        let mode = req.command.mode()?;

        let [me, ai] = [self.side, other(self.side)];
        let bought = data::ai_pick(AI_FACTION, self.credits(AI_FACTION, ai)).expect("a known nation");
        let side = |faction: &str, picks: &[u8]| json!({ "faction": faction, "loadout": lines(faction, picks), "deployment": [] });
        self.setup = json!({
            "sides": { side_name(me): side(&req.faction, &picks), side_name(ai): side(AI_FACTION, &bought) },
            "commanders": { side_name(me): mode, side_name(ai): "builtin" },
        });
        self.modes = self.setup["commanders"].clone();
        self.versions = Some(VERSIONS.clone());
        (self.phase, self.turn) = (Phase::Deploy, Some((Side::Defender, self.now)));
        (self.changed, self.new_setup) = (true, true);
        if ai == Side::Defender {
            self.pass_turn(self.now);
        }
        Ok(())
    }

    fn credits(&self, faction: &str, side: Side) -> i32 {
        data::credits(faction, side_name(side), self.credits).expect("a known nation")
    }

    fn faction(&self, side: Side) -> &str {
        self.setup["sides"][side_name(side)]["faction"].as_str().expect("the loadouts are in")
    }

    /// The units of a side before the battle, in the order of its roster.
    fn units(&self, side: Side) -> Vec<Value> {
        let own = self.setup["sides"][side_name(side)].to_string();
        list(&data::deploy_units_json(&self.map, side_name(side), &own).expect("the loadout was checked"))
    }

    fn width(&self) -> i32 {
        data::map(&self.map).expect("a known map").raw.cols
    }

    /// The hexes where a side may deploy something.
    fn zone(&self, side: Side) -> Vec<i32> {
        let m = data::map(&self.map).expect("a known map");
        let rows = data::zone(&self.map, side_name(side)).expect("a known side");
        (rows[0] * m.raw.cols..(rows[1] + 1) * m.raw.cols).filter(|&i| m.ter[i as usize].is_land()).collect()
    }

    fn can_place(&self, side: Side, item: usize, hex: i32, taken: &[u8]) -> bool {
        data::can_place(&self.map, side_name(side), self.faction(side), item as i32, hex, taken).expect("a hex of the map")
    }

    fn put(&mut self, side: Side, units: Vec<(Value, Value)>) {
        let row = |(u, hex): (Value, Value)| json!({ "unitId": u["id"], "typeId": u["typeId"], "hex": hex });
        self.setup["sides"][side_name(side)]["deployment"] = units.into_iter().map(row).collect();
        (self.changed, self.new_setup) = (true, true);
    }

    pub fn deploy(&mut self, req: Deploy) -> Result<(), Refusal> {
        let bad = |detail| Refusal(StatusCode::BAD_REQUEST, "invalid_deploy", Some(detail));
        Game::one_side(&req.r#as)?;
        self.in_phase(Phase::Deploy)?;
        let side = self.side;
        if self.turn.is_none_or(|(turn, _)| turn != side) {
            return Err(NOT_YOUR_TURN);
        }
        let m = data::map(&self.map).expect("a known map");
        let (width, height) = (m.raw.cols as i64, m.raw.rows as i64);
        let units = self.units(side);
        let mut taken = vec![0; m.n()];
        let mut placed: BTreeMap<usize, Value> = BTreeMap::new();
        for p in &req.placements {
            let k = units.iter().position(|u| u["id"] == p.unit.as_str());
            let k = k.filter(|k| !placed.contains_key(k)).ok_or(bad("unknown_unit"))?;
            if !(0..width).contains(&p.hex.q) || !(0..height).contains(&p.hex.r) {
                return Err(bad("out_of_zone"));
            }
            let hex = (p.hex.r * width + p.hex.q) as usize;
            if taken[hex] != 0 {
                return Err(bad("occupied"));
            }
            let item = item(self.faction(side), units[k]["typeId"].as_str().unwrap_or("")).expect("a type of the roster");
            if !self.can_place(side, item, hex as i32, &taken) {
                return Err(bad("out_of_zone"));
            }
            taken[hex] = 1;
            placed.insert(k, json!({ "q": p.hex.q, "r": p.hex.r }));
        }
        self.put(side, placed.into_iter().map(|(k, hex)| (units[k].clone(), hex)).collect());
        if !req.draft {
            self.pass_turn(self.now);
        }
        Ok(())
    }

    /// Ends the turn of the side that deploys: what it left out is placed. After the attacker the battle begins.
    fn pass_turn(&mut self, at: i64) {
        let Some((side, _)) = self.turn else { return };
        self.place_rest(side);
        if side == Side::Attacker {
            return self.open(at);
        }
        self.turn = Some((Side::Attacker, at));
        if self.side == Side::Defender {
            self.pass_turn(at);
        }
    }

    /// Where the core would place the unit, or the nearest hex that is free (`src/api/fake/rooms.ts`). A unit without room
    /// stays out of the battle.
    fn place_rest(&mut self, side: Side) {
        let width = self.width();
        let units = self.units(side);
        let faction = self.faction(side);
        let items: Vec<u8> = units.iter().map(|u| item(faction, u["typeId"].as_str().unwrap()).unwrap() as u8).collect();
        let plan = data::auto_deploy(&self.map, side_name(side), faction, &items).expect("items of the nation");
        let zone = self.zone(side);
        let at = |u: &Value| u["hex"]["q"].as_i64().zip(u["hex"]["r"].as_i64()).map(|(q, r)| r as i32 * width + q as i32);
        let mut taken = vec![0; data::map(&self.map).expect("a known map").n()];
        let mut hexes: Vec<Option<i32>> = units.iter().map(at).collect();
        hexes.iter().flatten().for_each(|&i| taken[i as usize] = 1);
        for (k, hex) in hexes.iter_mut().enumerate().filter(|(_, hex)| hex.is_none()) {
            let want = if plan[k] >= 0 { plan[k] } else { zone[0] };
            let free = |i: &i32| self.can_place(side, items[k] as usize, *i, &taken);
            let far = |i: &i32| data::dist(&self.map, want, *i).expect("a hex of the map");
            // The wanted one is the nearest to itself, and of two as near the first one wins.
            *hex = zone.iter().copied().filter(free).min_by_key(far);
            if let Some(i) = *hex {
                taken[i as usize] = 1;
            }
        }
        let hex = |i: i32| json!({ "q": i % width, "r": i / width });
        self.put(side, units.into_iter().zip(hexes).filter_map(|(u, i)| Some((u, hex(i?)))).collect());
    }

    /// Begins the battle.
    fn open(&mut self, at: i64) {
        let mut setup = self.setup.clone();
        (setup["mapId"], setup["seed"]) = (self.map.as_str().into(), self.seed.into());
        let mut live = Live::new(&setup.to_string()).expect("the setup was checked");
        for side in SIDES {
            refresh(&mut live, side, &mut Vec::new());
        }
        self.live = Some(live);
        (self.phase, self.turn, self.anchor, self.changed) = (Phase::Battle, None, Some(at), true);
    }

    /// Decides on one command, the same way each time it comes (ADR 0002, 4.2). What `act` finds is kept with the match,
    /// unless it is an error. `None` is a command that was accepted.
    fn decide(
        &mut self,
        id: &CommandId,
        cost: i32,
        going_on: bool,
        act: impl FnOnce(&mut Game) -> Result<Option<&'static str>, Refusal>,
    ) -> Result<Option<String>, Refusal> {
        if let Some(reason) = self.known.get(&id.0) {
            return Ok(reason.as_str().map(str::to_owned));
        }
        let full = self.count.saturating_add(cost) > MOST_COMMANDS;
        if full && !going_on {
            return Ok(Some("too_many_commands".into()));
        }
        if self.phase == Phase::Ended {
            // A full match may always go on, so it says the same when it is over.
            return if full { Ok(None) } else { Err(MATCH_ENDED) };
        }
        let reason = act(self)?;
        if !full {
            self.count += cost;
            self.receipts.push(json!({ "id": id.0, "reason": reason }));
            self.known.insert(id.0.clone(), reason.into());
            self.changed = true;
        }
        Ok(reason.map(str::to_owned))
    }

    /// `CommandAck`.
    fn ack(&mut self, id: CommandId, reason: Option<String>) -> Value {
        self.asked[0] += 1;
        self.asked[1] += reason.is_some() as u32;
        match reason {
            None => json!({ "id": id.0, "accepted": true, "appliesInMs": 0 }),
            Some(reason) => json!({ "id": id.0, "accepted": false, "reason": reason }),
        }
    }

    pub fn command(&mut self, c: Command) -> Value {
        let reason = self.decide(&c.id, 1, false, |g| Ok(g.order(&c.unit, &c.order)));
        self.ack(c.id, reason.unwrap_or_else(|e| Some(e.1.into())))
    }

    /// Gives the order now, or says why not.
    fn order(&mut self, unit: &str, what: &Order) -> Option<&'static str> {
        let side = side_name(self.side);
        let Some(live) = self.live.as_mut() else { return Some("wrong_phase") };
        let (order, hex) = match what {
            Order::Move { to } => (json!({ "type": "move", "to": to }), json!(to)),
            Order::Fire { at } => (json!({ "type": "fire", "at": at }), json!(at)),
            Order::Patrol { to } => (json!({ "type": "patrol", "to": to }), json!(to)),
            Order::Stop => (json!({ "type": "stop" }), Value::Null),
            Order::Attack { target } => {
                let known = live.resolve(side, target).expect("a side");
                if known.is_empty() {
                    return Some("target_not_visible");
                }
                let known = parse(&known);
                (json!({ "type": "attack", "target": known["unitId"], "toward": known["hex"] }), known["hex"].clone())
            }
        };
        let reason = live.apply(side, unit, &order.to_string()).expect("an order of the API");
        if !reason.is_empty() {
            return Some(reason);
        }
        // An order to a unit that the AI commands takes the unit out of its hands.
        if self.modes[side] != "manual" && !live.is_manual(unit) {
            live.set_manual(unit, true).expect("a unit of the side");
        }
        let links = &mut self.links[self.side as usize];
        match what {
            // A unit that attacks something else now keeps its place in the order of aiming.
            Order::Attack { target } => match links.iter_mut().find(|(u, _)| u == unit) {
                Some(link) => link.1 = target.clone(),
                None => links.push((unit.into(), target.clone())),
            },
            Order::Patrol { .. } => {}
            _ => links.retain(|(u, _)| u != unit),
        }
        let mut command = order;
        command.as_object_mut().map(|c| c.remove("toward"));
        self.orders.push(json!({ "at": self.minute, "side": side, "unitId": unit, "issuer": "human", "command": command, "hex": hex }));
        None
    }

    /// `ControlRequest`. Before the battle there is nothing to control, which is no decision on the command.
    pub fn control(&mut self, req: Control) -> Result<Value, Refusal> {
        Game::one_side(&req.r#as)?;
        let (cost, going_on) = match &req.change {
            Change::Setup { setup } => (setup.mode().map(|_| 1)?, false),
            Change::Manual { units, .. } => (units.0.len() as i32, false),
            Change::Pace { speed, paused } => (1, speed.is_none() && *paused == Some(false)),
        };
        let reason = self.decide(&req.id, cost, going_on, |g| {
            g.in_phase(Phase::Battle)?;
            g.change(&req.change)
        })?;
        Ok(self.ack(req.id, reason))
    }

    fn change(&mut self, change: &Change) -> Result<Option<&'static str>, Refusal> {
        let side = side_name(self.side);
        let live = self.live.as_mut().expect("a battle under way has its state");
        match change {
            Change::Setup { setup } => {
                let mode = setup.mode()?;
                live.set_commander(side, mode).expect("a side and a mode");
                self.modes[side] = mode.into();
            }
            // An enemy unit and one that does not exist get the same answer.
            Change::Manual { units: Units(units), .. } if !units.iter().all(|u| live.owns(side, u)) => return Ok(Some("not_your_unit")),
            Change::Manual { units: Units(units), manual } => {
                for unit in units {
                    live.set_manual(unit, *manual).expect("a unit of the side");
                }
            }
            Change::Pace { speed, paused } => {
                self.milli = self.game_time() as i32;
                self.anchor = Some(self.now);
                self.speed = speed.map_or(self.speed, |Speed(speed)| speed);
                self.paused = paused.unwrap_or(self.paused);
                self.changed = true;
            }
        }
        Ok(None)
    }

    /// Before the battle nobody has lost: the match is void. During the deployment there is no way out.
    pub fn resign(&mut self, during: Option<String>) -> Result<(), Refusal> {
        if self.phase == Phase::Ended {
            return Err(MATCH_ENDED);
        }
        if during.is_some_and(|during| during != phase_name(self.phase)) {
            return Err(WRONG_PHASE);
        }
        match self.phase {
            Phase::Loadout => self.finish("void", None, self.now),
            Phase::Battle => self.finish("resign", Some(self.side), self.now),
            _ => return Err(WRONG_PHASE),
        }
        Ok(())
    }

    /// `SyncResponse` for the player, who has the events up to `since`.
    pub fn answer(&self, acks: Vec<Value>, since: i32) -> Value {
        let deployed = self.phase != Phase::Loadout && self.versions.is_some();
        let mut all = json!({
            "matchId": self.id,
            "kind": "solo",
            "mySide": side_name(self.side),
            "mapId": self.map,
            "rev": self.rev + self.changed as i32,
            "opponent": {
                "displayName": "내장 AI",
                "connected": true,
                "faction": deployed.then_some(AI_FACTION),
            },
            "acks": acks,
            "phase": phase_name(self.phase),
        });
        let more = match self.phase {
            Phase::Loadout => {
                let credits = |(name, _): &(&str, _)| (name.to_string(), self.credits(name, self.side).into());
                let credits: Map<String, Value> = rules_replay::NATIONS.iter().map(credits).collect();
                json!({ "remainingMs": null, "credits": credits, "submitted": false, "opponentSubmitted": true })
            }
            Phase::Deploy => {
                let (turn, since) = self.turn.expect("a deployment has a turn");
                let width = self.width();
                let hex = |i: i32| json!({ "q": i % width, "r": i / width });
                json!({
                    "turn": side_name(turn),
                    "remainingMs": (since + DEPLOY_MS - self.now).max(0),
                    "zone": self.zone(self.side).into_iter().map(hex).collect::<Value>(),
                    "myUnits": self.units(self.side).into_iter().map(api_unit).collect::<Value>(),
                })
            }
            Phase::Battle => self.battle(since),
            Phase::Ended => json!({ "result": self.result.clone().unwrap_or_else(|| self.void()) }),
        };
        if let (Some(all), Value::Object(mut more)) = (all.as_object_mut(), more) {
            all.append(&mut more);
        }
        all
    }

    fn battle(&self, since: i32) -> Value {
        let (side, live) = (side_name(self.side), self.live.as_ref().expect("a battle under way has its state"));
        let mut v = parse(&live.view(side, &json!(self.links[self.side as usize]).to_string()).expect("the links are of this battle"));
        v["myUnits"] = list(&v["myUnits"].take().to_string()).into_iter().map(battle_unit).collect();
        let as_of = v.as_object_mut().and_then(|v| v.remove("asOf"));
        let mut events = self.told.clone();
        for (e, seq) in self.events.iter().zip(self.last_event + 1..).filter(|(_, seq)| *seq > since) {
            let mut e = e.clone();
            e["seq"] = seq.into();
            events.push(e);
        }
        // Orders are carried out at once, and the enemy is shown as of this minute (ADR 0002, 4.1).
        v["enemy"] = json!({ "asOf": as_of, "ageMs": 0, "refreshMs": 0 });
        v["pending"] = json!([]);
        v["events"] = events.into();
        v["cursor"] = (self.last_event + self.events.len() as i32).to_string().into();
        v["remainingMin"] = (DUR_MIN - self.minute).into();
        v["pace"] = json!({ "speed": self.speed, "paused": self.paused, "fixed": false });
        v["command"] = json!({ "setup": { "mode": self.modes[side] }, "usage": null });
        v
    }

    /// The result of a match that counts for nothing. The verdict means nothing either.
    fn void(&self) -> Value {
        let (score, losses) = (json!({ "objectives": 0, "enemyLosses": 0, "bonus": 0 }), json!({ "strengthLost": 0, "unitsDestroyed": 0 }));
        json!({
            "verdict": "draw",
            "endReason": "void",
            "voidReason": if self.versions.is_none() { "setup" } else { "version" },
            "score": { "mine": score, "enemy": score },
            "losses": { "mine": losses, "enemy": losses },
            "standing": null,
        })
    }
}

pub fn phase_name(phase: Phase) -> &'static str {
    PHASES[phase as usize].0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_verdicts_are_those_of_the_fake_server() {
        let fake = parse(include_str!("../tests/fake/answers.json"));
        let all = fake["verdicts"].as_array().unwrap();
        assert_eq!(all.len(), 19);
        for x in all {
            let (name, points) = verdict(x["diff"].as_i64().unwrap());
            assert_eq!((name, points), (x["verdict"].as_str().unwrap(), x["points"].as_i64().unwrap() as i32), "{x}");
        }
    }
}
