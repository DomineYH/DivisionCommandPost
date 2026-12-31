//! A server that forgets the battle after every request: saved and resumed each minute, it goes as one kept in memory.

mod kit;

use kit::*;
use rules_core::data::SHIPPED;
use rules_json::live::Live;
use serde_json::{Value, json};

const SIDES: [&str; 2] = ["attacker", "defender"];
type Links = Vec<(String, String)>;

/// Made-up choices, the same in every run.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, faces: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % faces as u64) as usize
    }
}

fn rows(text: &str) -> Vec<Value> {
    maybe(text).as_array().cloned().unwrap_or_default()
}

fn text(links: &Links) -> String {
    json!(links).to_string()
}

/// Both sides get the ledger of the minute. The attacks whose contact is gone leave `links`, and are counted.
fn refresh(b: &mut Live, links: &mut Links) -> (String, usize) {
    b.refresh("defender", "[]").unwrap();
    let r = b.refresh("attacker", &text(links)).unwrap();
    let cut = maybe(&r)["cut"].as_array().cloned().unwrap_or_default();
    links.retain(|l| !cut.iter().any(|unit| *unit == l.0));
    (r, cut.len())
}

/// What a player does with a unit, as the server hands it to the battle. The contact if it is an attack.
fn act(b: &mut Live, dice: usize, unit: &str, contact: Option<&str>) -> (&'static str, Option<String>) {
    match (dice, contact) {
        (0 | 1, _) => {
            b.set_manual(unit, dice == 0).unwrap();
            ("manual", None)
        }
        (2, _) => {
            b.set_commander("attacker", if unit.ends_with('3') { "builtin" } else { "manual" }).unwrap();
            ("commander", None)
        }
        (_, Some(no)) if dice > 4 => {
            let known = json(&b.resolve("attacker", no).unwrap());
            let order = json!({ "type": "attack", "target": known["unitId"], "toward": known["hex"] });
            (b.apply("attacker", unit, &order.to_string()).unwrap(), Some(no.into()))
        }
        _ => (b.apply("attacker", unit, &json!({ "type": "move", "to": at(dice as i32 * 5, 9) }).to_string()).unwrap(), None),
    }
}

fn the_same_way(of: &str, minutes: i32) {
    let mut setup = json(of);
    setup["commanders"] = json!({ "attacker": "manual", "defender": "builtin" });
    let map = setup["mapId"].as_str().unwrap().to_owned();
    let mut dice = Dice(977);
    let mut kept = live(&setup);
    let mut links = Links::new();
    refresh(&mut kept, &mut links);
    let mut other = Live::resume(&map, &kept.save()).unwrap();
    let mut given: Vec<Value> = Vec::new();
    let (mut attacks, mut lost) = (0, 0);
    while kept.minute() < minutes && kept.ended().is_empty() {
        let minute = kept.minute();
        let shown = kept.view("attacker", &text(&links)).unwrap();
        assert_eq!(other.view("attacker", &text(&links)).unwrap(), shown, "minute {minute}");
        assert_eq!(other.view("defender", "[]").unwrap(), kept.view("defender", "[]").unwrap(), "minute {minute}");
        let v = json(&shown);
        let (units, contacts) = (v["myUnits"].as_array().unwrap(), v["contacts"].as_array().unwrap());
        for _ in 0..dice.roll(3) {
            let unit = units[dice.roll(units.len())]["id"].as_str().unwrap();
            let contact = contacts.get(dice.roll(contacts.len().max(1))).map(|c| c["contactId"].as_str().unwrap());
            let what = dice.roll(9);
            let (answer, attack) = act(&mut kept, what, unit, contact);
            assert_eq!(act(&mut other, what, unit, contact), (answer, attack.clone()), "minute {minute}");
            if answer.is_empty() {
                links.retain(|l| l.0 != unit);
                attacks += attack.is_some() as usize;
                links.extend(attack.map(|no| (unit.to_owned(), no)));
            }
        }
        kept.step();
        other.step();
        let mut same = links.clone();
        let refreshed = refresh(&mut kept, &mut links);
        assert_eq!(refresh(&mut other, &mut same), refreshed, "minute {minute}");
        lost += refreshed.1;
        for side in SIDES {
            assert_eq!(other.take_events(side).unwrap(), kept.take_events(side).unwrap(), "minute {minute}");
        }
        assert_eq!(other.take_ai_orders(), kept.take_ai_orders(), "minute {minute}");
        assert_eq!(other.hash(), kept.hash(), "minute {minute}");
        given.extend(rows(&other.inputs()));
        other = Live::resume(&map, &other.save()).unwrap();
    }
    assert!(attacks > 0 && lost > 0, "{attacks} attacks, {lost} lost");
    // What the server has written down, minute by minute, is the record of the battle.
    let mut whole = record(&setup, &kept, "time");
    for (seq, x) in given.iter_mut().enumerate() {
        x["order"] = seq.into();
    }
    assert_eq!(whole["inputs"].as_array().unwrap().len(), given.len());
    whole["inputs"] = given.into();
    assert_eq!(rules_replay::battle(SHIPPED, &whole, kept.minute()).unwrap().hash(), kept.hash());
}


#[test]
fn a_battle_saved_every_minute_goes_the_same_way_on_baek() {
    the_same_way(include_str!("../../replay/fixtures/replay-baek-core-4.json"), 480);
}

#[test]
fn a_battle_saved_every_minute_goes_the_same_way_on_hoeng() {
    the_same_way(include_str!("../../replay/fixtures/replay-hoeng-core-4.json"), 480);
}

#[test]
fn a_battle_saved_every_minute_goes_the_same_way_on_dabu() {
    the_same_way(include_str!("../../replay/fixtures/replay-orders-core-4.json"), 480);
}

#[test]
fn what_is_no_state_is_refused() {
    let state = live(&json(include_str!("../../replay/fixtures/replay-hoeng-core-4.json"))).save();
    assert!(Live::resume("hoeng", &state).is_ok());
    assert_eq!(Live::resume("moon", &state).err(), Some("map"));
    for bad in [&[][..], &state[1..], &state[..state.len() - 1]] {
        assert_eq!(Live::resume("hoeng", bad).err(), Some("state"));
    }
}
