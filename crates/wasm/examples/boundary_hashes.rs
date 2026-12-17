//! `boundary_hashes <replay.json>`: hashes of what the boundary gives out of a battle. `scripts/wasm-hashes.mjs` makes the
//! same calls of the WASM build, `scripts/engines.sh` compares the two.

use rules_core::canon::sha256_hex;
use rules_wasm::live::Live;
use rules_wasm::replay::Replay;
use serde_json::{Value, json};

const SIDES: [&str; 2] = ["attacker", "defender"];

fn main() {
    let file = std::env::args().nth(1).expect("usage: boundary_hashes <replay.json>");
    let text = std::fs::read_to_string(&file).unwrap();
    let record: Value = serde_json::from_str(&text).unwrap();
    let mut replay = Replay::open(&text).unwrap();
    let minutes = [0, 60, replay.duration()];
    let line = |name: String, text: &str| println!("{name} {}", sha256_hex(text.as_bytes()));
    for minute in minutes {
        for view in ["attacker", "defender", "all"] {
            line(format!("frame.{minute}.{view}"), &replay.frame(minute, view).unwrap());
        }
    }
    println!("replay {}", replay.hash().unwrap());

    // The recorded orders in a battle that a server runs. It aims no attacks, so it may end otherwise than the record.
    let mut live = Live::new(&text).unwrap();
    let inputs = record["inputs"].as_array().unwrap();
    let text = |x: &Value| x.as_str().unwrap().to_string();
    loop {
        let minute = live.minute();
        for x in inputs.iter().filter(|x| x["at"] == minute) {
            match x["kind"].as_str().unwrap() {
                "order" => {
                    let mut order = x["command"].clone();
                    if let Some(toward) = x.get("toward") {
                        order["toward"] = toward.clone();
                    }
                    live.apply(&text(&x["side"]), &text(&x["unitId"]), &order.to_string()).unwrap();
                }
                "commander" => live.set_commander(&text(&x["side"]), &text(&x["mode"])).unwrap(),
                "manual" => {
                    for id in x["unitIds"].as_array().unwrap() {
                        live.set_manual(&text(id), x["manual"] == true).unwrap();
                    }
                }
                _ => {}
            }
        }
        if minutes.contains(&minute) {
            for side in SIDES {
                // A link for every unit: a made-up number is shown as it is.
                let shown: Value = serde_json::from_str(&live.view(side, "[]").unwrap()).unwrap();
                let ids = shown["myUnits"].as_array().unwrap().iter().map(|u| json!([u["id"], "c1"]));
                let links = ids.collect::<Value>().to_string();
                line(format!("refresh.{minute}.{side}"), &live.refresh(side, &links).unwrap());
                line(format!("view.{minute}.{side}"), &live.view(side, &links).unwrap());
                line(format!("events.{minute}.{side}"), &live.take_events(side).unwrap());
            }
            line(format!("ai.{minute}"), &live.take_ai_orders());
            line(format!("all.{minute}"), &live.all().unwrap());
        }
        if minute == minutes[2] {
            break;
        }
        live.step();
    }
    line("inputs".into(), &live.inputs());
    println!("live {}", live.hash());
}
