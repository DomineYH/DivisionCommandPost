//! What the requests of a match carry, in the shapes of `src/api/types.ts`. What does not have its shape is refused before
//! the database is asked anything.
use crate::{INVALID, Refusal};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

const EXTERNAL_AI: Refusal = Refusal(StatusCode::FORBIDDEN, "external_ai_not_allowed", None);

/// `RoomSettings` without the two that a solo match has no choice in.
#[derive(Deserialize)]
pub struct Settings {
    #[serde(rename = "mapId")]
    pub map: String,
    pub season: String,
    pub speed: i32,
    pub credits: i32,
    pub sides: String,
}

impl Settings {
    pub fn check(&self) -> Result<(), Refusal> {
        let ok = rules_replay::MAPS.iter().any(|m| m.0 == self.map)
            && ["spring", "summer", "autumn", "winter"].contains(&self.season.as_str())
            && [1, 2, 5, 10].contains(&self.speed)
            && [80, 100, 130].contains(&self.credits)
            && ["host_attacker", "host_defender", "random"].contains(&self.sides.as_str());
        if ok { Ok(()) } else { Err(INVALID) }
    }
}

/// `SyncRequest`.
#[derive(Deserialize, Default)]
pub struct Sync {
    #[serde(default)]
    pub commands: Commands,
    #[serde(default)]
    pub since: Cursor,
    pub r#as: Option<String>,
}

/// `EventCursor`: digits only.
#[derive(Deserialize, Default)]
#[serde(try_from = "String")]
pub struct Cursor(pub i32);

impl TryFrom<String> for Cursor {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Cursor, &'static str> {
        let digits = text.bytes().all(|b| b.is_ascii_digit());
        text.parse().ok().filter(|_| digits).map(Cursor).ok_or("cursor")
    }
}

/// Not more than an adapter sends at once.
#[derive(Deserialize, Default)]
#[serde(try_from = "Vec<Command>")]
pub struct Commands(pub Vec<Command>);

impl TryFrom<Vec<Command>> for Commands {
    type Error = &'static str;

    fn try_from(all: Vec<Command>) -> Result<Commands, &'static str> {
        if all.len() <= 200 { Ok(Commands(all)) } else { Err("commands") }
    }
}

#[derive(Deserialize, Default)]
pub struct Resign {
    pub during: Option<String>,
}

/// `SideCommandSetup`. What an external AI needs is not looked at: there is none yet.
#[derive(Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum Setup {
    Manual,
    Builtin,
    External,
}

impl Setup {
    pub fn mode(&self) -> Result<&'static str, Refusal> {
        match self {
            Setup::Manual => Ok("manual"),
            Setup::Builtin => Ok("builtin"),
            Setup::External => Err(EXTERNAL_AI),
        }
    }
}

/// `LoadoutRequest`.
#[derive(Deserialize)]
pub struct Loadout {
    pub faction: String,
    pub units: Vec<Line>,
    pub command: Setup,
    pub r#as: Option<String>,
}

#[derive(Deserialize)]
pub struct Line {
    #[serde(rename = "typeId")]
    pub id: String,
    pub count: i64,
}

/// `DeployRequest`.
#[derive(Deserialize)]
pub struct Deploy {
    pub placements: Vec<Place>,
    #[serde(default)]
    pub draft: bool,
    pub r#as: Option<String>,
}

#[derive(Deserialize)]
pub struct Place {
    #[serde(rename = "unitId")]
    pub unit: String,
    pub hex: Hex,
}

#[derive(Deserialize, Serialize)]
pub struct Hex {
    pub q: i64,
    pub r: i64,
}

/// `Command`.
#[derive(Deserialize)]
pub struct Command {
    pub id: CommandId,
    #[serde(rename = "unitId")]
    pub unit: String,
    #[serde(flatten)]
    pub order: Order,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Order {
    Move { to: Hex },
    Attack { target: String },
    Stop,
    Fire { at: Hex },
    Patrol { to: Hex },
}

/// `ControlRequest`.
#[derive(Deserialize)]
pub struct Control {
    pub id: CommandId,
    pub r#as: Option<String>,
    #[serde(flatten)]
    pub change: Change,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Change {
    Setup {
        setup: Setup,
    },
    Manual {
        #[serde(rename = "unitIds")]
        units: Units,
        manual: bool,
    },
    Pace {
        speed: Option<Speed>,
        paused: Option<bool>,
    },
}

/// As long as `command_receipts` takes it. Postgres has no text with a zero in it.
#[derive(Deserialize, Clone)]
#[serde(try_from = "String")]
pub struct CommandId(pub String);

impl TryFrom<String> for CommandId {
    type Error = &'static str;

    fn try_from(id: String) -> Result<CommandId, &'static str> {
        let ok = (1..=64).contains(&id.chars().count()) && !id.contains('\0');
        if ok { Ok(CommandId(id)) } else { Err("id") }
    }
}

/// At least one, each once: every one of them counts as a command.
#[derive(Deserialize)]
#[serde(try_from = "Vec<String>")]
pub struct Units(pub Vec<String>);

impl TryFrom<Vec<String>> for Units {
    type Error = &'static str;

    fn try_from(units: Vec<String>) -> Result<Units, &'static str> {
        let different = units.iter().collect::<BTreeSet<_>>().len();
        if different > 0 && different == units.len() { Ok(Units(units)) } else { Err("unitIds") }
    }
}

#[derive(Deserialize, Clone, Copy)]
#[serde(try_from = "i32")]
pub struct Speed(pub i32);

impl TryFrom<i32> for Speed {
    type Error = &'static str;

    fn try_from(speed: i32) -> Result<Speed, &'static str> {
        if [1, 2, 5, 10].contains(&speed) { Ok(Speed(speed)) } else { Err("speed") }
    }
}
