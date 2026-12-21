//! Plays the battles of the fixed replays and writes them to `crates/replay/fixtures`, all but the served one, which
//! `src/api/replay.test.ts` records. `npm run data` runs both when the rules or the data have changed.

#[path = "../tests/kit/mod.rs"]
mod kit;

use kit::{at, json, links, maybe, order, record};
use rules_wasm::data::{ai_pick, auto_deploy, build_roster_json, data_json, deploy_units_json, nation};
use rules_wasm::live::Live;
use serde_json::{Value, json};
use std::collections::BTreeSet;

const SIDES: [&str; 2] = ["attacker", "defender"];
/// The end of the battles that the fake server seeds.
const SHORT: i32 = 180;

/// What the built-in AI buys for both sides.
fn picks(nations: [&str; 2], credits: [i32; 2]) -> [Vec<u8>; 2] {
    [0, 1].map(|k| ai_pick(nations[k], credits[k]).unwrap())
}

/// Both sides deploy their picks automatically.
fn setup(map: &str, nations: [&str; 2], picks: [Vec<u8>; 2], commanders: [&str; 2], seed: u32) -> Value {
    let data = json(&data_json().unwrap());
    let width = data["maps"].as_array().unwrap().iter().find(|m| m["id"] == map).unwrap()["width"].as_i64().unwrap() as i32;
    let side = |k: usize| {
        let (name, faction) = (SIDES[k], nations[k]);
        let nation = data["nations"].as_array().unwrap().iter().find(|n| n["id"] == faction).unwrap();
        let type_id = |item: u64| format!("{faction}-{}", nation["items"][item as usize]["id"].as_str().unwrap());
        let picks = &picks[k];
        let bought = (0..).zip(picks).filter(|(_, n)| **n > 0);
        let loadout: Value = bought.map(|(i, n)| json!({ "typeId": type_id(i), "count": n })).collect();
        let roster = json(&build_roster_json(faction, picks).unwrap());
        let items: Vec<u8> = roster.as_array().unwrap().iter().map(|e| e["item"].as_u64().unwrap() as u8).collect();
        let hexes = auto_deploy(map, name, faction, &items).unwrap();
        let placed = (1..).zip(hexes.iter().zip(&items)).filter(|(_, (i, _))| **i >= 0);
        let deployment: Value = placed
            .map(|(n, (i, item))| {
                let hex = json!({ "q": i % width, "r": i / width });
                json!({ "unitId": format!("{name}-{n}"), "typeId": type_id(*item as u64), "hex": hex })
            })
            .collect();
        let own = json!({ "displayName": name, "faction": faction, "loadout": loadout, "deployment": deployment });
        assert!(deploy_units_json(map, name, &own.to_string()).is_ok());
        own
    };
    json!({
        "mapId": map,
        "seed": seed,
        "sides": { "attacker": side(0), "defender": side(1) },
        "commanders": { "attacker": commanders[0], "defender": commanders[1] },
    })
}

/// Two built-in AIs with a regiment and a gun each. A player takes a battalion out of the AI's hands, and gives up.
fn resignation() -> Value {
    let buy = |faction, gun| nation(faction).unwrap().items.iter().map(|it| (it.id == "reg" || it.id == gun) as u8).collect();
    let setup = setup("dabu", ["rok", "kpa"], [buy("rok", "m3"), buy("kpa", "a76")], ["builtin"; 2], 3);
    let mut b = Live::new(&setup.to_string()).unwrap();
    while b.minute() < 90 {
        if b.minute() == 3 {
            order(&mut b, "attacker", "attacker-2", json!({ "type": "move", "to": at(26, 5) }));
            b.set_manual("attacker-2", true).unwrap();
        }
        b.step();
    }
    assert_eq!(b.ended(), "");
    let mut r = record(&setup, &b, "resign");
    r["end"]["by"] = "attacker".into();
    named(r, "match-2", "summer")
}

/// Two built-in AIs with the usual credits, for the whole 36 hours.
fn full_length() -> Value {
    let nations = ["rok", "pva"];
    let mut setup = setup("baek", nations, picks(nations, [130, 100]), ["builtin"; 2], 12345);
    // This record has the loadouts in the order in which the AI buys.
    for (name, faction) in SIDES.into_iter().zip(nations) {
        let n = nation(faction).unwrap();
        let turn = |line: &Value| n.ai.iter().position(|&i| line["typeId"] == format!("{faction}-{}", n.items[i as usize].id));
        setup["sides"][name]["loadout"].as_array_mut().unwrap().sort_by_key(turn);
    }
    let mut b = Live::new(&setup.to_string()).unwrap();
    while b.ended().is_empty() {
        b.step();
    }
    assert_eq!((b.ended(), b.minute()), ("time", 2160));
    named(record(&setup, &b, b.ended()), "match-baek-36h", "autumn")
}

fn named(mut r: Value, match_id: &str, season: &str) -> Value {
    r["matchId"] = match_id.into();
    r["season"] = season.into();
    r["sides"]["attacker"]["displayName"] = "공격 지휘관".into();
    r["sides"]["defender"]["displayName"] = "방어 지휘관".into();
    r
}

/// Two built-in AIs, until one side has nothing left that holds ground.
fn annihilation() -> Value {
    let nations = ["pva", "rok"];
    let setup = setup("hoeng", nations, picks(nations, [130, 20]), ["builtin"; 2], 4);
    let mut b = Live::new(&setup.to_string()).unwrap();
    while b.ended().is_empty() {
        b.step();
    }
    assert_eq!(b.ended(), "annihilation");
    record(&setup, &b, b.ended())
}

/// Every kind of input: a player who attacks what the side is shown, refreshed every other minute, hands the battle over to
/// the AI and takes single units back. The only fixed replay with the Japanese.
fn orders() -> Value {
    let nations = ["rok", "ija"];
    let setup = setup("dabu", nations, picks(nations, [130, 100]), ["manual", "builtin"], 7);
    let mut b = Live::new(&setup.to_string()).unwrap();
    let mut attacks: Vec<(String, String)> = Vec::new();
    while b.minute() < SHORT {
        let minute = b.minute();
        let linked = |x: &[(String, String)]| links(&x.iter().map(|(u, c)| (u.as_str(), c.as_str())).collect::<Vec<_>>());
        if minute % 2 == 0 {
            b.refresh("defender", "[]").unwrap();
            let cut = maybe(&b.refresh("attacker", &linked(&attacks)).unwrap())["cut"].as_array().cloned().unwrap_or_default();
            attacks.retain(|(u, _)| !cut.iter().any(|x| x == u));
        }
        let v = json(&b.view("attacker", &linked(&attacks)).unwrap());
        let contacts = v["contacts"].as_array().unwrap();
        for (k, u) in v["myUnits"].as_array().unwrap().iter().enumerate() {
            let id = u["id"].as_str().unwrap();
            let free = u["order"]["type"] == "hold" || u["order"]["type"] == "move";
            // One unit in seven each minute, so that orders come at all times.
            if minute % 7 != k as i32 % 7 || !free || minute >= 120 {
                continue;
            }
            let contact = contacts.get(k % contacts.len().max(1));
            let order = match (u["branch"].as_str().unwrap(), contact) {
                ("art" | "mor", Some(c)) => json!({ "type": "fire", "at": c["hex"] }),
                ("inf" | "arm" | "eng", Some(c)) => {
                    let known = json(&b.resolve("attacker", c["contactId"].as_str().unwrap()).unwrap());
                    json!({ "type": "attack", "target": known["unitId"], "toward": known["hex"] })
                }
                ("rec", _) => json!({ "type": "patrol", "to": { "q": u["hex"]["q"], "r": u["hex"]["r"].as_i64().unwrap() + 3 } }),
                ("inf", None) if minute % 4 == 1 => json!({ "type": "stop" }),
                ("inf" | "arm" | "eng", None) => json!({ "type": "move", "to": { "q": u["hex"]["q"], "r": 12 } }),
                _ => continue,
            };
            if b.apply("attacker", id, &order.to_string()).unwrap().is_empty() && order["type"] == "attack" {
                attacks.retain(|(u, _)| u != id);
                attacks.push((id.into(), contact.unwrap()["contactId"].as_str().unwrap().into()));
            }
        }
        match minute {
            120 => b.set_commander("attacker", "builtin").unwrap(),
            125 => ["attacker-2", "attacker-3"].map(|u| b.set_manual(u, true).unwrap()).into_iter().collect(),
            140 => b.set_manual("attacker-2", false).unwrap(),
            150 => b.set_commander("defender", "external").unwrap(),
            _ => {}
        }
        b.step();
    }
    let inputs = json(&b.inputs());
    let kind = |x: &Value| match x["kind"].as_str().unwrap() {
        "order" => format!("order.{}", x["command"]["type"].as_str().unwrap()),
        "aim" if x["toward"].is_null() => "aim.lost".into(),
        kind => kind.to_string(),
    };
    let kinds: BTreeSet<String> = inputs.as_array().unwrap().iter().map(kind).collect();
    let all = ["aim", "aim.lost", "commander", "manual", "order.attack", "order.fire", "order.move", "order.patrol", "order.stop"];
    assert_eq!(kinds, all.map(String::from).into());
    assert_eq!(b.ended(), "");
    record(&setup, &b, "time")
}

fn main() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../replay/fixtures");
    let replays = [("dabu", resignation()), ("baek", full_length()), ("hoeng", annihilation()), ("orders", orders())];
    for (name, replay) in replays {
        let file = format!("{dir}/replay-{name}-{}.json", replay["ruleVersion"].as_str().unwrap());
        std::fs::write(&file, format!("{replay:#}\n")).unwrap();
        let (minutes, inputs) = (&replay["duration"], replay["inputs"].as_array().unwrap().len());
        println!("replay-{name}: {minutes} minutes, {inputs} inputs, {}, {}", replay["end"]["reason"], replay["endHash"]);
    }
}
