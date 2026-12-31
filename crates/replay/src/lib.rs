//! Reads a replay file (`Replay` in `src/api/types.ts`) into what the rules core plays. The core knows no JSON.

use rules_core::battle::{Battle, Setup, SideSetup, UnitSetup};
use rules_core::canon::{Canon, sha256_hex};
use rules_core::data::{DataSet, SHIPPED};
use rules_core::deploy::build_roster;
use rules_core::replay::{Command, Input, TimedInput};
use rules_core::save::{RULE_VERSION, STATE_FORMAT};
use rules_core::state::{Commander, Hex};
use rules_core::types::{MapId, Nation, NationId, RawMap, Side};
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// The names that replays and the API use.
pub const SIDES: [(&str, Side); 2] = [("attacker", Side::Attacker), ("defender", Side::Defender)];
pub const MAPS: [(&str, MapId); 3] = [("dabu", MapId::Dabu), ("baek", MapId::Baek), ("hoeng", MapId::Hoeng)];
pub const NATIONS: [(&str, NationId); 4] =
    [("rok", NationId::Rok), ("kpa", NationId::Kpa), ("pva", NationId::Pva), ("ija", NationId::Ija)];
pub const COMMANDERS: [(&str, Commander); 3] =
    [("manual", Commander::Manual), ("builtin", Commander::Builtin), ("external", Commander::External)];
/// Why a battle was over. The rules know the first two only, the server ends it for the others.
const END_REASONS: [(&str, &str); 5] =
    [("time", "time"), ("annihilation", "annihilation"), ("resign", "resign"), ("forfeit", "forfeit"), ("void", "void")];

#[derive(Debug)]
pub struct Replay {
    pub setup: Setup,
    /// In the order in which they take effect.
    pub inputs: Vec<TimedInput>,
    pub duration: i32,
    pub end_reason: &'static str,
    pub end_hash: String,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum ParseError {
    Json(String),
    /// Recorded under other rules or data: the same inputs would give another battle.
    RuleVersion(String),
    DataVersion(String),
    /// A field is absent or has the wrong type. Numbers must be integers in range.
    Field(&'static str),
    /// A field names something that the core does not have.
    Unknown(&'static str, String),
    /// More units of an item than the nation may field, or fewer than none.
    Loadout(String),
    /// A placement that does not match the units of the loadout.
    Deployment(String),
    OffMap { q: i64, r: i64 },
}

/// The `dataVersion` of replays: the SHA-256 of the canonical bytes of the data.
pub fn data_version(data: &DataSet) -> String {
    let mut bytes = Vec::new();
    data.put(&mut bytes);
    sha256_hex(&bytes)
}

/// What the server and the browser compare: the rules, the data and the state format that this build carries.
pub fn versions_json() -> String {
    json!({ "rule": RULE_VERSION, "data": data_version(SHIPPED), "stateFormat": STATE_FORMAT }).to_string()
}

pub fn parse(data: &DataSet, json: &str) -> Result<Replay, ParseError> {
    let v: Value = serde_json::from_str(json).map_err(|e| ParseError::Json(e.to_string()))?;
    let (setup, inputs) = record(data, &v)?;
    Ok(Replay {
        inputs,
        setup,
        duration: minute(&v, "duration")?,
        end_reason: named(field(&v, "end")?, "reason", &END_REASONS)?,
        end_hash: text(&v, "endHash")?.into(),
    })
}

/// What a battle under these rules and data began with and was given.
fn record(data: &DataSet, v: &Value) -> Result<(Setup, Vec<TimedInput>), ParseError> {
    let rules = text(v, "ruleVersion")?;
    if rules != RULE_VERSION {
        return Err(ParseError::RuleVersion(rules.into()));
    }
    let version = text(v, "dataVersion")?;
    if version != data_version(data) {
        return Err(ParseError::DataVersion(version.into()));
    }
    let setup = setup(data, v)?;
    let inputs = inputs(&data.maps[setup.map as usize], v)?;
    Ok((setup, inputs))
}

/// The battle of `v` when it had run for `minute` minutes and taken the inputs of that minute, as if restored from its
/// save: nothing that happened before is left to be taken. `v` has the fields of a replay without those of its end.
/// `None` if `v` is no such battle under these rules and data.
pub fn battle(data: &'static DataSet, v: &Value, minute: i32) -> Option<Battle> {
    let (setup, inputs) = record(data, v).ok()?;
    let mut b = Battle::new(data, &setup).ok()?;
    let mut rest = inputs.iter().peekable();
    loop {
        while let Some(x) = rest.next_if(|x| x.at == b.minute()) {
            b.feed(&x.input).ok()?;
        }
        if b.minute() >= minute || b.ended().is_some() {
            break;
        }
        b.step();
    }
    if b.minute() != minute || rest.next().is_some() {
        return None;
    }
    Battle::restore(data, setup.map, &b.save()).ok()
}

/// The battle that the `mapId`, `seed`, `sides` and `commanders` of a replay set up.
pub fn setup(data: &DataSet, v: &Value) -> Result<Setup, ParseError> {
    let map = named(v, "mapId", &MAPS)?;
    let m = &data.maps[map as usize];
    let (all, commanders) = (field(v, "sides")?, field(v, "commanders")?);
    let mut units = Vec::new();
    let mut side = |(key, side): (&'static str, Side)| {
        let own = field(all, key)?;
        let nation = named(own, "faction", &NATIONS)?;
        units.extend(roster(&data.nations[nation as usize], m, (key, side), own)?);
        Ok(SideSetup { nation, commander: named(commanders, key, &COMMANDERS)? })
    };
    let [attacker, defender] = SIDES;
    let sides = [side(attacker)?, side(defender)?];
    // The low 32 bits of the seed (ADR 0001, decision 3).
    Ok(Setup { map, seed: int(v, "seed")? as u32, sides, units })
}

/// The units that the loadout of a side buys, `attacker-1` and so on, where the deployment puts them. A unit that the
/// deployment leaves out found no room.
pub fn roster(n: &Nation, m: &RawMap, (key, side): (&str, Side), own: &Value) -> Result<Vec<UnitSetup>, ParseError> {
    let faction = text(own, "faction")?;
    let mut picks = vec![0u8; n.items.len()];
    for line in list(own, "loadout")? {
        let id = text(line, "typeId")?;
        let item = n.items.iter().position(|it| format!("{faction}-{}", it.id) == id);
        let item = item.ok_or_else(|| ParseError::Unknown("typeId", id.into()))?;
        let total = u8::try_from(int(line, "count")?).ok().and_then(|count| picks[item].checked_add(count));
        picks[item] = total.filter(|&k| k <= n.items[item].max).ok_or_else(|| ParseError::Loadout(id.into()))?;
    }
    let mut placed = BTreeMap::new();
    for d in list(own, "deployment")? {
        let id = text(d, "unitId")?;
        if placed.insert(id, (text(d, "typeId")?, hex(m, field(d, "hex")?)?)).is_some() {
            return Err(ParseError::Deployment(id.into()));
        }
    }
    let mut units = Vec::new();
    for (k, e) in build_roster(n, &picks).into_iter().enumerate() {
        let id = format!("{key}-{}", k + 1);
        let idx = match placed.remove(id.as_str()) {
            Some((item, _)) if item != format!("{faction}-{}", n.items[e.item as usize].id) => {
                return Err(ParseError::Deployment(id));
            }
            at => at.map(|(_, idx)| idx),
        };
        units.push(UnitSetup { id, side, item: e.item, name: e.name, grp: e.grp, idx });
    }
    match placed.pop_first() {
        Some((id, _)) => Err(ParseError::Deployment(id.into())),
        None => Ok(units),
    }
}

/// Sorted by `(at, order)`, then one input for each unit that a `manual` names.
fn inputs(m: &RawMap, v: &Value) -> Result<Vec<TimedInput>, ParseError> {
    let mut rows = Vec::new();
    for x in list(v, "inputs")? {
        rows.push((minute(x, "at")?, int(x, "order")?, x));
    }
    rows.sort_by_key(|&(at, order, _)| (at, order));
    let mut out = Vec::new();
    for (at, _, x) in rows {
        for input in input(m, x)? {
            out.push(TimedInput { at, input });
        }
    }
    Ok(out)
}

fn input(m: &RawMap, x: &Value) -> Result<Vec<Input>, ParseError> {
    let unit = || Ok(text(x, "unitId")?.to_string());
    Ok(vec![match text(x, "kind")? {
        "order" => Input::Order { side: named(x, "side", &SIDES)?, unit: unit()?, cmd: command(m, field(x, "command")?, x)? },
        "aim" => {
            let toward = field(x, "toward")?;
            Input::Aim { unit: unit()?, toward: if toward.is_null() { None } else { Some(hex(m, toward)?) } }
        }
        "commander" => Input::Commander { side: named(x, "side", &SIDES)?, mode: named(x, "mode", &COMMANDERS)? },
        "manual" => {
            let on = field(x, "manual")?.as_bool().ok_or(ParseError::Field("manual"))?;
            let unit = |id: &Value| Ok(id.as_str().ok_or(ParseError::Field("unitIds"))?.to_string());
            return list(x, "unitIds")?.iter().map(|id| Ok(Input::Manual { unit: unit(id)?, on })).collect();
        }
        kind => return Err(ParseError::Unknown("kind", kind.into())),
    }])
}

/// The order `c`. The hex at which an attack is aimed is the `toward` of `x`.
pub fn command(m: &RawMap, c: &Value, x: &Value) -> Result<Command, ParseError> {
    Ok(match text(c, "type")? {
        "move" => Command::Move { to: hex(m, field(c, "to")?)? },
        "attack" => Command::Attack { target: text(c, "target")?.into(), toward: hex(m, field(x, "toward")?)? },
        "fire" => Command::Fire { to: hex(m, field(c, "at")?)? },
        "patrol" => Command::Patrol { to: hex(m, field(c, "to")?)? },
        "stop" => Command::Stop,
        other => return Err(ParseError::Unknown("type", other.into())),
    })
}

fn field<'a>(v: &'a Value, key: &'static str) -> Result<&'a Value, ParseError> {
    v.get(key).ok_or(ParseError::Field(key))
}

fn text<'a>(v: &'a Value, key: &'static str) -> Result<&'a str, ParseError> {
    field(v, key)?.as_str().ok_or(ParseError::Field(key))
}

fn list<'a>(v: &'a Value, key: &'static str) -> Result<&'a [Value], ParseError> {
    field(v, key)?.as_array().map(Vec::as_slice).ok_or(ParseError::Field(key))
}

fn int(v: &Value, key: &'static str) -> Result<i64, ParseError> {
    field(v, key)?.as_i64().ok_or(ParseError::Field(key))
}

fn minute(v: &Value, key: &'static str) -> Result<i32, ParseError> {
    int(v, key)?.try_into().map_err(|_| ParseError::Field(key))
}

fn named<T: Copy>(v: &Value, key: &'static str, names: &[(&str, T)]) -> Result<T, ParseError> {
    let name = text(v, key)?;
    let found = names.iter().find(|(x, _)| *x == name);
    found.map(|&(_, x)| x).ok_or_else(|| ParseError::Unknown(key, name.into()))
}

/// Column and row are checked apart: a column past the edge would name a hex of the next row.
fn hex(m: &RawMap, v: &Value) -> Result<Hex, ParseError> {
    let (q, r) = (int(v, "q")?, int(v, "r")?);
    if (0..m.cols as i64).contains(&q) && (0..m.rows as i64).contains(&r) {
        Ok((r * m.cols as i64 + q) as Hex)
    } else {
        Err(ParseError::OffMap { q, r })
    }
}
