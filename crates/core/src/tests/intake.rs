//! Orders from outside, from `src/engine/battle.test.ts`: why they are refused, and that refusals change nothing.

use super::kit::{MANUAL, hex as at};
use crate::battle::{Battle, OffMap, Reject};
use crate::data::DEMO;
use crate::probe::auto_setup;
use crate::replay::{Command, Input};
use crate::types::Side::{Attacker, Defender};
use crate::types::{MapId, NationId};

fn battle() -> Battle {
    Battle::new(&DEMO, &auto_setup(MapId::Baek, [NationId::Rok, NationId::Pva], 7, 100, MANUAL)).unwrap()
}

#[test]
fn reject_reasons() {
    let b = battle();
    let attack = |target: &str, toward| Command::Attack { target: target.into(), toward };
    for (side, unit, cmd, want) in [
        (Attacker, "u99", Command::Stop, Some(Reject::UnknownUnit)),
        (Defender, "u2", Command::Stop, Some(Reject::NotOwn)),
        (Attacker, "u2", attack("u3", at(21, 9)), Some(Reject::CannotAttack)),
        (Attacker, "u11", attack("u31", at(21, 9)), Some(Reject::CannotAttack)), // Artillery does not assault.
        (Attacker, "u9", Command::Patrol { to: at(6, 12) }, Some(Reject::PatrolUnavailable)),
        (Attacker, "u2", Command::Fire { to: at(21, 9) }, Some(Reject::NotArtillery)),
        (Attacker, "u15", Command::Fire { to: at(12, 20) }, Some(Reject::OutOfRange)),
        (Attacker, "u11", Command::Fire { to: at(14, 1) }, Some(Reject::TooClose)),
        (Attacker, "u11", Command::Fire { to: at(20, 9) }, None),
        (Attacker, "u5", Command::Move { to: at(20, 8) }, None),
    ] {
        assert_eq!(b.check(side, unit, &cmd), Ok(want), "{unit} {cmd:?}");
    }
}

#[test]
fn moving_artillery_cannot_fire() {
    let mut b = battle();
    assert_eq!(b.apply(Attacker, "u12", &Command::Move { to: at(19, 2) }), Ok(None));
    b.step();
    assert_eq!(b.check(Attacker, "u12", &Command::Fire { to: at(21, 11) }), Ok(Some(Reject::Moving)));
}

#[test]
fn a_rejected_order_leaves_the_state_unchanged() {
    let mut b = battle();
    let before = b.hash();
    assert_eq!(b.apply(Attacker, "u15", &Command::Fire { to: at(12, 20) }), Ok(Some(Reject::OutOfRange)));
    assert_eq!(b.apply(Defender, "u2", &Command::Move { to: at(20, 8) }), Ok(Some(Reject::NotOwn)));
    assert_eq!(b.hash(), before);
}

/// A hex the map does not have is an error of the caller, not a refusal by the rules.
#[test]
fn hexes_off_the_map_are_errors() {
    let mut b = battle();
    let before = b.hash();
    let off = b.map().n() as u16;
    let target = String::from("u31");
    for cmd in [Command::Move { to: off }, Command::Attack { target, toward: off }, Command::Fire { to: off }, Command::Patrol { to: u16::MAX }] {
        let want = OffMap(cmd.hex().unwrap());
        assert_eq!(b.check(Attacker, "u2", &cmd), Err(want));
        assert_eq!(b.apply(Attacker, "u2", &cmd), Err(want));
        assert_eq!(b.feed(&Input::Order { side: Attacker, unit: "u2".into(), cmd }), Err(want));
    }
    assert_eq!(b.aim("u2", Some(off)), Err(OffMap(off)));
    assert_eq!(b.feed(&Input::Aim { unit: "u2".into(), toward: Some(off) }), Err(OffMap(off)));
    assert_eq!(b.hash(), before);
}

#[test]
fn a_unit_that_found_no_room_takes_no_part() {
    let mut setup = auto_setup(MapId::Baek, [NationId::Rok, NationId::Pva], 7, 100, MANUAL);
    let (inf, gun) = (1, 10);
    setup.units[inf].idx = None;
    setup.units[gun].idx = None;
    let mut b = Battle::new(&DEMO, &setup).unwrap();
    assert!(!b.state().units[inf].alive && !b.state().units[gun].alive);
    let to = at(20, 8);
    assert_eq!(b.apply(Attacker, "u2", &Command::Move { to }), Ok(Some(Reject::Dead)));
    assert_eq!(b.apply(Attacker, "u2", &Command::Attack { target: "u31".into(), toward: to }), Ok(Some(Reject::CannotAttack)));
    assert_eq!(b.apply(Attacker, "u2", &Command::Patrol { to }), Ok(Some(Reject::PatrolUnavailable)));
    assert_eq!(b.apply(Attacker, "u11", &Command::Fire { to }), Ok(Some(Reject::Dead)));
    b.step();
    assert!(Battle::restore(&DEMO, MapId::Baek, &b.save()).is_ok());
}
