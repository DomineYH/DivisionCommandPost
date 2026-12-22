//! Whole battles between two built-in AIs on the data of the tests, for the time that a battle takes and for what becomes of
//! them:
//! `cargo run -q --release -p rules-core --example ai_battles -- [--trace] dabu rok kpa 100 1 100` (map, attacker, defender,
//! credits, first and last seed).
//!
//! One tab-separated line per battle: the arguments, the minute and the reason of the end, the score, losses and kills by
//! side, the events by kind, the orders of the AI and the milliseconds taken. With `--trace`, one line per minute.

use rules_core::battle::{Battle, Event};
use rules_core::data::FIXED;
use rules_core::fx::Fx;
use rules_core::probe::Matchup;
use rules_core::state::{Commander, Order, State};
use rules_core::types::{MapId, NationId};
use std::fmt::Debug;
use std::time::Instant;

fn key(x: impl Debug) -> String {
    format!("{x:?}").to_lowercase()
}

fn named<T: Copy + Debug>(all: &[T], name: &str) -> T {
    *all.iter().find(|x| key(x) == name).unwrap_or_else(|| panic!("{name} is none of {all:?}"))
}

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let trace = args.first().is_some_and(|x| x == "--trace");
    args.drain(..trace as usize);
    let [map, atk, def, credits, first, last] = args.as_slice() else { panic!("see the head of this file") };
    let nations = [atk, def].map(|x| named(&[NationId::Rok, NationId::Kpa, NationId::Pva, NationId::Ija], x));
    let map_id = named(&[MapId::Dabu, MapId::Baek, MapId::Hoeng], map);
    let int = |x: &str| x.parse::<u32>().expect("a number");
    for seed in int(first)..=int(last) {
        let setup = Matchup { map: map_id, nations, seed, commanders: [Commander::Builtin; 2] }.auto(&FIXED, int(credits) as i32);
        let started = Instant::now();
        let mut b = Battle::new(&FIXED, &setup).expect("a legal setup");
        if trace {
            println!("{}", trace_line(&b));
        }
        while b.ended().is_none() {
            b.step();
            if trace {
                println!("{}", trace_line(&b));
            }
        }
        let micros = started.elapsed().as_micros();
        if trace {
            continue;
        }
        let mut events = [0; 5];
        for e in b.take_events() {
            let kind = match e {
                Event::Assault { .. } => 0,
                Event::Ambush { .. } => 1,
                Event::Fire { .. } => 2,
                Event::Retreat { .. } => 3,
                Event::Capture { .. } => 4,
            };
            events[kind] += 1;
        }
        let ai_orders = b.take_ai_orders().len();
        let (sides, score) = (&b.state().sides, b.score());
        let mut row = vec![map.clone(), atk.clone(), def.clone(), credits.clone(), seed.to_string(), b.minute().to_string()];
        row.extend(b.ended().map(key));
        row.extend(score.map(|x| x.to_string()));
        row.extend(sides.each_ref().map(|x| x.lost.round().to_string()));
        row.extend(sides.each_ref().map(|x| x.kills.to_string()));
        row.extend(events.map(|x| x.to_string()));
        row.extend([ai_orders.to_string(), format!("{}.{:03}", micros / 1000, micros % 1000)]);
        println!("{}", row.join("\t"));
    }
}

/// The state in whole numbers. The fields after `|` decide nothing by themselves in that minute, but tell why the ones
/// before it part in two traces.
fn trace_line(b: &Battle) -> String {
    let s: &State = b.state();
    let digits = |xs: &mut dyn Iterator<Item = u8>| xs.map(|x| x.to_string()).collect::<String>();
    let opt = |x: Option<u16>| x.map_or(-1, i32::from);
    let mut out = vec![
        format!("minute={}", s.minute),
        format!("rng={}", s.rng.state()),
        format!("owner={}", digits(&mut s.obj_owner.iter().map(|&x| x as u8))),
    ];
    out.extend((0..2).map(|k| format!("seen{k}={}", digits(&mut s.seen[k].iter().copied()))));
    for (i, u) in s.units.iter().enumerate() {
        let order = match u.order {
            None => "-".to_string(),
            Some(Order::Move { dest }) => format!("move:{dest}"),
            Some(Order::Attack { tid, toward, .. }) => format!("attack:{}:{toward}", tid + 1),
        };
        out.push(format!("u{}={},{},{},{order}", i + 1, opt(u.idx), opt(u.next), u.alive as u8));
    }
    out.push("|".into());
    out.extend((0..2).map(|k| format!("vis{k}={}", digits(&mut s.vis[k].iter().map(|&x| x as u8)))));
    for (i, u) in s.units.iter().enumerate() {
        let path: Vec<String> = u.path.iter().map(|x| x.to_string()).collect();
        let full = Fx::from_int(b.item(i as u16).ammo);
        let ammo = [Fx::ONE, Fx::from_int(3), full - Fx::HALF].iter().filter(|&&x| u.ammo >= x).count();
        let began = u.next.map_or(-1, |_| s.t - u.step_el);
        let n = i + 1;
        out.push(format!("path{n}={} began{n}={began} ent{n}={} ammo{n}={ammo}", path.join(","), u.ent / 180));
    }
    out.join(" ")
}
