//! What the screens and the server need before a battle: the rule data, rosters, deployment, distances.

use crate::names::*;
use rules_core::data::SHIPPED;
use rules_core::deploy;
use rules_core::fx::Fx;
use rules_core::hex::{self, Map, prep_map};
use rules_core::state::Hex;
use rules_core::types::{Nation, Scenario, UnitItem};
use rules_core::view::{OwnOrder, deploy_view};
use rules_replay::{MAPS, NATIONS};
use serde_json::{Value, json};
use std::sync::LazyLock;

/// Prepared once: the server tries every hex of a map when a unit finds its place taken.
static PREPARED: LazyLock<Vec<Map>> = LazyLock::new(|| SHIPPED.maps.iter().map(prep_map).collect());

const TERRAIN: [&str; 5] = ["plain", "hill", "mountain", "river", "sea"];

pub fn map(name: &str) -> Result<&'static Map, Fail> {
    Ok(&PREPARED[find(&MAPS, name, "map")? as usize])
}

pub fn nation(name: &str) -> Result<&'static Nation, Fail> {
    Ok(&SHIPPED.nations[find(&NATIONS, name, "nation")? as usize])
}

fn hex_of(m: &Map, i: i32) -> Result<Hex, Fail> {
    Hex::try_from(i).ok().filter(|&i| (i as usize) < m.n()).ok_or("hex")
}

/// In hundredths, which `tests/data.rs` holds to be exact.
pub fn hundredths(x: Fx) -> Result<i32, Fail> {
    narrow(Fx::from_raw(x.raw().checked_mul(100).ok_or("number")?).round())
}

pub fn data_json() -> Result<String, Fail> {
    let item = |it: &UnitItem| {
        Ok(json!({
            "id": it.id,
            "name": it.n,
            "unit": it.un,
            "branch": branch(it.t),
            "size": it.sz,
            "count": it.cnt,
            "men": it.men,
            "softAttack100": hundredths(it.sa)?,
            "hardAttack100": hundredths(it.ha)?,
            "defense100": hundredths(it.df)?,
            "mobility": mobility(it.mv),
            "spot": it.spot,
            "range": it.rng,
            "ammo": it.ammo,
            "cost": it.cost,
            "max": it.max,
            "description": it.d,
        }))
    };
    let nation = |n: &Nation| {
        Ok(json!({
            "id": nation_name(n),
            "era": n.era,
            "description": n.blurb,
            "defenderCreditPct": n.def_credit_pct,
            "attackerPoints": n.atk_points,
            "items": n.items.iter().map(item).collect::<Result<Vec<Value>, Fail>>()?,
        }))
    };
    let nations = SHIPPED.nations.iter().map(nation).collect::<Result<Vec<Value>, Fail>>()?;
    let maps: Value = MAPS.iter().map(|&(id, k)| map_json(id, &PREPARED[k as usize], &SHIPPED.scenarios[k as usize])).collect();
    Ok(json!({ "nations": nations, "maps": maps }).to_string())
}

/// `BattleMap` of the API.
fn map_json(id: &str, m: &Map, scn: &Scenario) -> Value {
    let marked = |x: &[u8]| (0..).zip(x).filter(|(_, v)| **v > 0).map(|(i, _)| i).collect::<Vec<i32>>();
    let objective = |(i, o): (usize, &rules_core::types::Objective)| {
        json!({ "id": objective_id(i), "name": o.n, "hex": { "q": o.q, "r": o.r }, "points": o.vp })
    };
    json!({
        "id": id,
        "name": m.raw.name,
        "subtitle": m.raw.sub,
        "width": m.raw.cols,
        "height": m.raw.rows,
        "terrain": m.ter.iter().map(|&t| TERRAIN[t as usize]).collect::<Vec<_>>(),
        "elevation": m.raw.el,
        "roads": marked(&m.rd),
        "towns": marked(&m.town),
        "streams": marked(&m.st),
        "objectives": m.raw.objs.iter().enumerate().map(objective).collect::<Value>(),
        "startHour": scn.start,
        "history": scn.hist,
    })
}

/// What the side has to spend in a match of `base` credits.
pub fn credits(nation_id: &str, side: &str, base: i32) -> Result<i32, Fail> {
    let base = u16::try_from(base).map_err(|_| "number")?;
    Ok(deploy::credits(nation(nation_id)?, parse_side(side)?, base.into()))
}

/// How many of each item of the nation the built-in AI buys.
pub fn ai_pick(nation_id: &str, credits: i32) -> Result<Vec<u8>, Fail> {
    Ok(deploy::ai_pick(nation(nation_id)?, credits))
}

/// `[{ item, name, grp }]`, `item` being an index into the items of the nation.
pub fn build_roster_json(nation_id: &str, picks: &[u8]) -> Result<String, Fail> {
    let n = nation(nation_id)?;
    if picks.len() != n.items.len() || picks.iter().zip(n.items).any(|(k, it)| *k > it.max) {
        return Err("picks");
    }
    let entry = |e: deploy::RosterEntry| json!({ "item": e.item, "name": e.name, "grp": e.grp });
    Ok(deploy::build_roster(n, picks).into_iter().map(entry).collect::<Value>().to_string())
}

/// The units of one side before the battle. `own` is that side in the form of `Replay.sides`; nothing else is needed, so
/// nothing of the enemy can get in. A unit that has no place in `deployment` has the hex null.
pub fn deploy_units_json(map_id: &str, side: &str, own: &str) -> Result<String, Fail> {
    let (m, side) = (map(map_id)?, parse_side(side)?);
    let own: Value = serde_json::from_str(own).map_err(|_| "json")?;
    let n = nation(own["faction"].as_str().ok_or("nation")?)?;
    let units = rules_replay::roster(n, m.raw, (side_name(side), side), &own).map_err(|e| code(&e))?;
    let units = deploy_view(n, &units);
    let shown = units.iter().map(|u| own_unit(m.raw.cols, n, u, own_order(m.raw.cols, &OwnOrder::Hold)));
    Ok(shown.collect::<Value>().to_string())
}

/// First and last row that the side may deploy in.
pub fn zone(map_id: &str, side: &str) -> Result<Vec<i32>, Fail> {
    let (first, last) = deploy::zone(map(map_id)?, parse_side(side)?);
    Ok(vec![first, last])
}

/// `occ` has a byte for each hex of the map, nonzero where a unit already stands.
pub fn can_place(map_id: &str, side: &str, nation_id: &str, item: i32, hex: i32, occ: &[u8]) -> Result<bool, Fail> {
    let (m, side, n) = (map(map_id)?, parse_side(side)?, nation(nation_id)?);
    let it = usize::try_from(item).ok().and_then(|i| n.items.get(i)).ok_or("item")?;
    let i = hex_of(m, hex)?;
    if occ.len() != m.n() {
        return Err("occ");
    }
    Ok(deploy::can_place(m, side, it, i, occ))
}

/// A hex for each of `items`, or -1 when there was no room.
pub fn auto_deploy(map_id: &str, side: &str, nation_id: &str, items: &[u8]) -> Result<Vec<i32>, Fail> {
    let (m, side, n) = (map(map_id)?, parse_side(side)?, nation(nation_id)?);
    let items: Option<Vec<&UnitItem>> = items.iter().map(|&i| n.items.get(i as usize)).collect();
    Ok(deploy::auto_deploy(m, side, &items.ok_or("item")?))
}

pub fn dist(map_id: &str, a: i32, b: i32) -> Result<i32, Fail> {
    let m = map(map_id)?;
    Ok(hex::dist(m, hex_of(m, a)?, hex_of(m, b)?))
}
