//! Small battles through the boundary, as JSON in and JSON out.
#![allow(dead_code)]

use rules_json::data;
use rules_json::live::Live;
use serde_json::{Value, json};

pub const COLS: i32 = 44;
pub const MANUAL: [&str; 2] = ["manual", "manual"];

/// An item of the side's nation and where one unit of it stands.
pub type Put = (&'static str, i32, i32);

pub fn json(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|e| panic!("{e}: {text}"))
}

/// JSON, or null for the empty string that stands for nothing.
pub fn maybe(text: &str) -> Value {
    if text.is_empty() { Value::Null } else { json(text) }
}

pub fn at(q: i32, r: i32) -> Value {
    json!({ "q": q, "r": r })
}

/// The smallest loadout that has the units, and their ids in the order of `units`. The rest of it finds no room.
fn side(name: &str, faction: &str, units: &[Put]) -> (Value, Vec<String>) {
    let data = json(&data::data_json().unwrap());
    let nation = data["nations"].as_array().unwrap().iter().find(|n| n["id"] == faction).unwrap();
    let items = nation["items"].as_array().unwrap();
    let count = |it: &Value| {
        let n = units.iter().filter(|u| it["id"] == u.0 && it["id"] != "hq").count() as u64;
        n.div_ceil(it["count"].as_u64().unwrap()) as u8
    };
    let picks: Vec<u8> = items.iter().map(count).collect();
    let roster = json(&data::build_roster_json(faction, &picks).unwrap());
    let mut free: Vec<(String, &Value)> = Vec::new();
    for (k, e) in roster.as_array().unwrap().iter().enumerate() {
        free.push((format!("{name}-{}", k + 1), &items[e["item"].as_u64().unwrap() as usize]["id"]));
    }
    let (mut deployment, mut ids) = (Vec::new(), Vec::new());
    for (item, q, r) in units {
        let (id, _) = free.remove(free.iter().position(|(_, x)| *x == item).unwrap());
        deployment.push(json!({ "unitId": id, "typeId": format!("{faction}-{item}"), "hex": at(*q, *r) }));
        ids.push(id);
    }
    let bought = items.iter().zip(&picks).filter(|(_, n)| **n > 0);
    let loadout: Value =
        bought.map(|(it, n)| json!({ "typeId": format!("{faction}-{}", it["id"].as_str().unwrap()), "count": n })).collect();
    (json!({ "displayName": name, "faction": faction, "loadout": loadout, "deployment": deployment }), ids)
}

/// A battle on White Horse Hill, ROK against KPA, and the ids of both sides' units.
pub fn setup(units: [&[Put]; 2], commanders: [&str; 2], seed: u32) -> (Value, [Vec<String>; 2]) {
    let (attacker, a) = side("attacker", "rok", units[0]);
    let (defender, d) = side("defender", "kpa", units[1]);
    let setup = json!({
        "mapId": "baek",
        "seed": seed,
        "sides": { "attacker": attacker, "defender": defender },
        "commanders": { "attacker": commanders[0], "defender": commanders[1] },
    });
    (setup, [a, d])
}

pub fn live(setup: &Value) -> Live {
    Live::new(&setup.to_string()).unwrap()
}

/// Every number in it is an integer of 32 bits.
pub fn assert_integers(v: &Value, path: &str) {
    match v {
        Value::Number(n) => assert!(n.as_i64().is_some_and(|n| i32::try_from(n).is_ok()), "{path}: {n}"),
        Value::Array(rows) => rows.iter().for_each(|x| assert_integers(x, &format!("{path}[]"))),
        Value::Object(fields) => fields.iter().for_each(|(k, x)| assert_integers(x, &format!("{path}.{k}"))),
        _ => {}
    }
}

pub fn view(b: &Live, side: &str) -> Value {
    json(&b.view(side, "[]").unwrap())
}

pub fn unit<'a>(view: &'a Value, id: &str) -> &'a Value {
    let units = view.get("myUnits").or(view.get("units")).unwrap().as_array().unwrap();
    units.iter().find(|u| u["id"] == id).unwrap()
}

pub fn links(pairs: &[(&str, &str)]) -> String {
    json!(pairs).to_string()
}

/// Gives an order that the rules must accept.
pub fn order(b: &mut Live, side: &str, unit: &str, order: Value) {
    assert_eq!(b.apply(side, unit, &order.to_string()), Ok(""), "{unit}: {order}");
}

/// Orders an attack on what the side is shown as `contact`, as the server does.
pub fn attack(b: &mut Live, side: &str, unit: &str, contact: &str) {
    let known = json(&b.resolve(side, contact).unwrap());
    order(b, side, unit, json!({ "type": "attack", "target": known["unitId"], "toward": known["hex"] }));
}

/// What a replay records of a battle that the server ended now for `reason`.
pub fn record(setup: &Value, b: &Live, reason: &str) -> Value {
    let versions = json(&rules_replay::versions_json());
    let mut r = setup.clone();
    r["matchId"] = "recorded".into();
    r["season"] = "summer".into();
    r["ruleVersion"] = versions["rule"].clone();
    r["dataVersion"] = versions["data"].clone();
    r["duration"] = b.minute().into();
    r["end"] = json!({ "reason": reason, "by": null });
    r["inputs"] = json(&b.inputs());
    r["endHash"] = b.hash().into();
    r
}
