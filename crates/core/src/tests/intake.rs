//! Orders from outside, from `src/engine/battle.test.ts`: why they are refused, and that refusals change nothing.

use super::kit::{MANUAL, hex as at, mini, steps};
use crate::battle::{AiReason, Battle, Event, OffMap, Reject, Setup};
use crate::data::FIXED;
use crate::orders::order_fire;
use crate::probe::Matchup;
use crate::replay::{Command, Input};
use crate::state::Commander;
use crate::types::Side::{Attacker, Defender};
use crate::types::{MapId, NationId};

fn setup() -> Setup {
    Matchup { map: MapId::Baek, nations: [NationId::Rok, NationId::Pva], seed: 7, commanders: MANUAL }.auto(&FIXED, 100)
}

fn battle() -> Battle {
    Battle::new(&FIXED, &setup()).unwrap()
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

/// Guns limber up for half their emplacement time (orders.ts:10): five minutes, or 20 ticks, for an `m2`.
#[test]
fn guns_limber_up_before_they_march() {
    let mut b = mini(&[(Attacker, "m2", 24, 3)], MANUAL);
    assert_eq!(b.item(0).emp, 10);
    assert_eq!(b.apply(Attacker, "u1", &Command::Move { to: at(24, 5) }), Ok(None));
    assert_eq!(b.s.units[0].delay, 20);
    steps(&mut b, 5);
    assert_eq!(b.s.units[0].next, None);
    b.step();
    assert!(b.s.units[0].next.is_some());
}

/// Minutes before the first round and minutes of fire (orders.ts:27).
#[test]
fn fire_missions_start_sooner_on_a_hex_that_is_observed() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Attacker, "m2", 24, 16)], MANUAL);
    let (seen, unseen) = (at(24, 11), at(24, 5));
    assert!(b.s.vis[0][seen as usize] && !b.s.vis[0][unseen as usize]);
    for (to, fpf, delay, left, obs) in [(seen, false, 3, 5, true), (unseen, false, 6, 5, false), (seen, true, 1, 4, true)] {
        assert!(order_fire(&b.env, &mut b.s, 1, to, fpf));
        let m = b.s.units[1].mission.clone().unwrap();
        assert_eq!((m.idx, m.delay, m.left, m.obs, m.fpf), (to, delay, left, obs, fpf));
    }
    // An order from outside takes the same way: three minutes pass, the fourth brings the first round.
    assert_eq!(b.apply(Attacker, "u2", &Command::Fire { to: seen }), Ok(None));
    steps(&mut b, 3);
    assert_eq!(b.take_events(), []);
    b.step();
    assert_eq!(b.take_events(), [Event::Fire { unit: 1, idx: seen }]);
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
    let mut setup = setup();
    let (inf, gun) = (1, 10);
    setup.units[inf].idx = None;
    setup.units[gun].idx = None;
    let mut b = Battle::new(&FIXED, &setup).unwrap();
    assert!(!b.state().units[inf].alive && !b.state().units[gun].alive);
    let to = at(20, 8);
    assert_eq!(b.apply(Attacker, "u2", &Command::Move { to }), Ok(Some(Reject::Dead)));
    assert_eq!(b.apply(Attacker, "u2", &Command::Attack { target: "u31".into(), toward: to }), Ok(Some(Reject::CannotAttack)));
    assert_eq!(b.apply(Attacker, "u2", &Command::Patrol { to }), Ok(Some(Reject::PatrolUnavailable)));
    assert_eq!(b.apply(Attacker, "u11", &Command::Fire { to }), Ok(Some(Reject::Dead)));
    b.step();
    assert!(Battle::restore(&FIXED, MapId::Baek, &b.save()).is_ok());
}

#[test]
fn ai_orders_are_taken_once_and_taking_keeps_the_hash() {
    let nations = [NationId::Rok, NationId::Kpa];
    let setup = Matchup { map: MapId::Dabu, nations, seed: 1, commanders: [Commander::Builtin; 2] }.auto(&FIXED, 100);
    let [mut a, mut b] = [(); 2].map(|_| Battle::new(&FIXED, &setup).unwrap());
    let mut taken = Vec::new();
    for _ in 0..30 {
        a.step();
        b.step();
        taken.extend(a.take_ai_orders());
        assert_eq!(a.take_ai_orders(), []);
    }
    assert!(taken.iter().any(|o| o.reason == AiReason::GoToObjective));
    assert_eq!(b.take_ai_orders(), taken);
    assert_eq!(a.hash(), b.hash());
}
