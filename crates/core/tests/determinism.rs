//! Same setup and inputs, same battle, also across a save and restore in the middle of it.

use rules_core::battle::Battle;
use rules_core::data::DEMO;
use rules_core::probe::auto_setup;
use rules_core::replay::{Command, Input, TimedInput};
use rules_core::state::Commander;
use rules_core::types::{MapId, NationId, Side};

const SAVED: i32 = 120;
const END: i32 = 180;

fn at(q: u16, r: u16) -> u16 {
    r * 44 + q
}

fn battle(seed: u32) -> Battle {
    let setup = auto_setup(MapId::Baek, [NationId::Rok, NationId::Pva], seed, 100, [Commander::Manual; 2]);
    Battle::new(&DEMO, &setup).unwrap()
}

/// Both sides march towards each other, then part of them turns back, so that contacts are made and lost.
fn script(b: &Battle) -> Vec<TimedInput> {
    let order = |at: i32, side, unit: &str, cmd| TimedInput { at, input: Input::Order { side, unit: unit.into(), cmd } };
    let mut inputs = Vec::new();
    for (i, u) in b.state().units.iter().enumerate() {
        let (there, back) = match u.side {
            Side::Attacker => (at(21, 14), at(20, 2)),
            Side::Defender => (at(21, 6), at(22, 26)),
        };
        inputs.push(order(0, u.side, &u.id, Command::Move { to: there + i as u16 % 5 }));
        if i % 2 == 0 {
            inputs.push(order(70 + i as i32, u.side, &u.id, Command::Move { to: back + i as u16 % 5 }));
        }
        if i % 3 == 0 {
            inputs.push(order(SAVED + 1, u.side, &u.id, Command::Move { to: there }));
        }
    }
    inputs.push(order(SAVED, Side::Attacker, "u5", Command::Stop));
    inputs.push(TimedInput { at: SAVED + 10, input: Input::Commander { side: Side::Defender, mode: Commander::External } });
    inputs
}

fn play(b: &mut Battle, inputs: &[TimedInput], until: i32) {
    while b.minute() < until {
        let now = b.minute();
        inputs.iter().filter(|x| x.at == now).for_each(|x| b.feed(&x.input).unwrap());
        b.step();
    }
}

#[test]
fn saved_and_restored_battles_write_the_same_bytes() {
    let mut b = battle(7);
    let inputs = script(&b);
    for minute in [0, 37, 120] {
        play(&mut b, &inputs, minute);
        let bytes = b.save();
        let back = Battle::restore(&DEMO, MapId::Baek, &bytes).unwrap();
        assert_eq!((back.save(), back.hash()), (bytes, b.hash()), "minute {minute}");
    }
}

#[test]
fn a_restored_battle_goes_on_like_the_one_that_was_saved() {
    let mut b = battle(7);
    let inputs = script(&b);
    play(&mut b, &inputs, SAVED);
    let s = b.state();
    let marching = s.units.iter().filter(|u| u.alive && u.step_el > 0).count();
    let contacts: usize = s.mem.iter().map(|m| m.iter().count()).sum();
    let ghosts: usize = s.ghosts.iter().map(Vec::len).sum();
    assert!(marching > 0 && contacts > 0 && ghosts > 0, "{marching} marching, {contacts} contacts, {ghosts} ghosts");
    let mut back = Battle::restore(&DEMO, MapId::Baek, &b.save()).unwrap();
    let saved = b.hash();
    play(&mut b, &inputs, END);
    play(&mut back, &inputs, END);
    assert_ne!(b.hash(), saved);
    assert_eq!(back.hash(), b.hash());

    let mut again = battle(7);
    play(&mut again, &inputs, END);
    assert_eq!(again.hash(), b.hash());
    let mut other = battle(8);
    play(&mut other, &inputs, END);
    assert_ne!(other.hash(), b.hash());
}

#[test]
fn reading_does_not_change_the_battle() {
    let mut b = battle(7);
    play(&mut b, &script(&battle(7)), 37);
    let before = b.save();
    let target = String::from("u31");
    for cmd in [
        Command::Move { to: at(22, 15) },
        Command::Attack { target, toward: at(21, 9) },
        Command::Fire { to: at(21, 11) },
        Command::Patrol { to: at(20, 6) },
        Command::Stop,
    ] {
        for (side, unit) in [(Side::Attacker, "u2"), (Side::Attacker, "u11"), (Side::Defender, "u33")] {
            b.check(side, unit, &cmd).unwrap();
        }
    }
    b.score();
    b.ended();
    b.hash();
    assert_eq!(b.save(), before);
}

/// A battle ends by the clock, and then stands still.
#[test]
fn a_battle_ends_after_36_hours() {
    use rules_core::battle::EndReason;
    let mut b = battle(7);
    play(&mut b, &[], 2159);
    assert_eq!(b.ended(), None);
    b.step();
    assert_eq!((b.minute(), b.ended()), (2160, Some(EndReason::Time)));
    assert_eq!(b.score()[0], 0); // Nobody moved: the defender holds every objective.
    let last = b.save();
    b.step();
    assert_eq!(b.save(), last);
    assert!(Battle::restore(&DEMO, MapId::Baek, &last).is_ok());
}
