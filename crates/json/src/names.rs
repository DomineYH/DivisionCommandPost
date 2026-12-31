//! The names and shapes that cross the boundary, those of `src/api/types.ts`. Every number is an integer of 32 bits.

use rules_core::battle::AiReason;
use rules_core::state::{Commander, Hex, Ident};
use rules_core::types::{Mobility, Nation, Side, UnitKind, WxKind};
use rules_core::view::{AiKind, OwnOrder, OwnUnit, Score, ShownContact, ShownGhost, SideView, Status, Tally};
use rules_replay::{COMMANDERS, NATIONS, ParseError, SIDES};
use serde_json::{Value, json};

/// What a call was given that the boundary does not take: the argument or field by name.
pub type Fail = &'static str;

/// The codes that `src/api/fake/engineSim.ts` and `src/api/replayPlayer.ts` give to a replay they cannot play.
pub fn code(e: &ParseError) -> Fail {
    match e {
        ParseError::RuleVersion(_) | ParseError::DataVersion(_) => "version",
        ParseError::Unknown("mapId", _) => "map",
        ParseError::Loadout(_) | ParseError::Unknown("typeId", _) => "loadout",
        ParseError::Deployment(_) => "deployment",
        ParseError::Json(_) | ParseError::Field(_) | ParseError::Unknown(..) | ParseError::OffMap { .. } => "field",
    }
}

pub fn find<T: Copy>(names: &[(&str, T)], name: &str, what: Fail) -> Result<T, Fail> {
    names.iter().find(|(x, _)| *x == name).map(|&(_, x)| x).ok_or(what)
}

/// Numbers cross in 32 bits. One that does not fit is an error, never another number.
pub fn narrow(n: i64) -> Result<i32, Fail> {
    i32::try_from(n).map_err(|_| "number")
}

pub fn parse_side(name: &str) -> Result<Side, Fail> {
    find(&SIDES, name, "side")
}

fn name_of<T: Copy + PartialEq>(names: &[(&'static str, T)], x: T) -> &'static str {
    names.iter().find(|(_, y)| *y == x).map_or("", |(name, _)| name)
}

pub fn side_name(side: Side) -> &'static str {
    name_of(&SIDES, side)
}

pub fn commander_name(mode: Commander) -> &'static str {
    name_of(&COMMANDERS, mode)
}

pub fn nation_name(n: &Nation) -> &'static str {
    name_of(&NATIONS, n.key)
}

pub fn type_id(n: &Nation, item: u8) -> String {
    format!("{}-{}", nation_name(n), n.items[item as usize].id)
}

pub fn objective_id(i: usize) -> String {
    format!("obj{}", i + 1)
}

pub fn branch(t: UnitKind) -> &'static str {
    match t {
        UnitKind::Inf => "inf",
        UnitKind::Art => "art",
        UnitKind::Mor => "mor",
        UnitKind::Arm => "arm",
        UnitKind::Rec => "rec",
        UnitKind::Eng => "eng",
        UnitKind::At => "at",
        UnitKind::Hq => "hq",
    }
}

pub fn mobility(mv: Mobility) -> &'static str {
    match mv {
        Mobility::Foot => "foot",
        Mobility::Truck => "truck",
        Mobility::Horse => "horse",
        Mobility::Track => "track",
    }
}

pub fn ai_command(act: AiKind) -> &'static str {
    match act {
        AiKind::Move => "move",
        AiKind::Attack => "attack",
        AiKind::Fire => "fire",
        AiKind::Patrol => "patrol",
        AiKind::Stop => "stop",
    }
}

/// The codes for which `src/api/fake/commander.ts` has sentences.
pub fn ai_reason(r: AiReason) -> &'static str {
    match r {
        AiReason::EvadeArtillery => "evade_artillery",
        AiReason::AdvanceArtillery => "advance_artillery",
        AiReason::FireOnGhost => "fire_on_ghost",
        AiReason::EvadeHq => "evade_hq",
        AiReason::EvadeRecon => "evade_recon",
        AiReason::AdvanceRecon => "advance_recon",
        AiReason::Patrol => "patrol",
        AiReason::BreakOff => "break_off",
        AiReason::Withdraw => "withdraw",
        AiReason::ReturnToPost => "return_to_post",
        AiReason::FollowInfantry => "follow_infantry",
        AiReason::AttackArmor => "attack_armor",
        AiReason::AttackAdjacent => "attack_adjacent",
        AiReason::RetakeObjective => "retake_objective",
        AiReason::GoToObjective => "go_to_objective",
        AiReason::Infiltrate => "infiltrate",
    }
}

pub fn weather(v: &SideView) -> Value {
    let kind = match v.wx {
        WxKind::Clear => "clear",
        WxKind::Cloud => "cloud",
        WxKind::Rain => "rain",
        WxKind::Storm => "storm",
        WxKind::Snow => "snow",
        WxKind::Fog => "fog",
    };
    json!({ "kind": kind, "tempC": v.temp })
}

pub fn objectives(v: &SideView) -> Value {
    let one = |(i, owner): (usize, &Side)| json!({ "id": objective_id(i), "owner": side_name(*owner) });
    v.objectives.iter().enumerate().map(one).collect()
}

pub fn score(x: &Score) -> Value {
    json!({ "objectives": x.objectives, "enemyLosses": x.enemy_losses, "bonus": x.bonus })
}

pub fn tally_score(x: &Tally) -> Value {
    json!({ "objectives": x.objectives, "enemyLosses": x.enemy_losses, "bonus": x.bonus })
}

/// `cols` is the width of the map, here and below.
pub fn hex(cols: i32, i: Hex) -> Value {
    json!({ "q": i as i32 % cols, "r": i as i32 / cols })
}

pub fn hexes(cols: i32, path: &[Hex]) -> Value {
    path.iter().map(|&i| hex(cols, i)).collect()
}

pub fn own_order(cols: i32, order: &OwnOrder) -> Value {
    match *order {
        OwnOrder::Hold => json!({ "type": "hold" }),
        OwnOrder::Move { to } => json!({ "type": "move", "to": hex(cols, to) }),
        OwnOrder::Attack { target } => json!({ "type": "attack", "target": format!("c{target}") }),
        OwnOrder::Fire { at } => json!({ "type": "fire", "at": hex(cols, at) }),
    }
}

/// `OwnUnit` of the API, but for `ammo10`, the ammunition in tenths, and `hex`, which is null for a unit not deployed.
pub fn own_unit(cols: i32, n: &Nation, u: &OwnUnit, order: Value) -> Value {
    let status = match u.status {
        Status::Ok => "ok",
        Status::Retreating => "retreating",
        Status::Destroyed => "destroyed",
    };
    json!({
        "id": u.id,
        "typeId": type_id(n, u.item),
        "name": u.name,
        "branch": branch(u.kind),
        "group": u.grp,
        "hex": u.hex.map(|i| hex(cols, i)),
        "strength": u.men,
        "strengthMax": u.men_max,
        "morale": u.morale,
        "ammo10": u.ammo10,
        "ammoMax": u.ammo_max,
        "entrench": u.entrench,
        "status": status,
        "order": order,
        "path": hexes(cols, &u.path),
        "nextHexAt": u.next_hex_at,
        "manual": u.manual,
        "emplaced": u.emplaced,
        "patrol": u.patrol.as_ref().map(|p| json!({ "to": hex(cols, p.to), "returnsAt": p.returns_at })),
    })
}

/// `own_unit` as the API has it (`toUnit` of `src/api/core/index.ts`).
pub fn api_unit(mut unit: Value) -> Value {
    let ammo = unit["ammo10"].as_i64();
    unit["ammo"] = ammo.map_or(Value::Null, |n| if n % 10 == 0 { (n / 10).into() } else { (n as f64 / 10.0).into() });
    unit.as_object_mut().map(|u| u.remove("ammo10"));
    unit
}

/// A unit in battle has a hex in the API, also one that found no room and was taken off at the start.
pub fn battle_unit(unit: Value) -> Value {
    let mut unit = api_unit(unit);
    if unit["hex"].is_null() {
        unit["hex"] = json!({ "q": 0, "r": 0 });
    }
    unit
}

/// An unidentified contact has three keys, no more: a key without a value would tell what is missing.
pub fn contact(cols: i32, c: &ShownContact) -> Value {
    let (no, at) = (format!("c{}", c.no), hex(cols, c.idx));
    match &c.ident {
        None => json!({ "level": "unidentified", "contactId": no, "hex": at }),
        Some(Ident { br, ap, en, mv }) => json!({
            "level": "identified",
            "contactId": no,
            "hex": at,
            "branch": branch(*br),
            "strengthApprox": ap,
            "entrenched": en,
            "moving": mv,
        }),
    }
}

pub fn ghost(cols: i32, x: &ShownGhost) -> Value {
    json!({ "hex": hex(cols, x.idx), "lastSeenAt": x.minute })
}
