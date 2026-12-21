//! The rules at their thresholds: one raw unit (2^-32) below, at, and one above.

use super::kit::*;
use crate::ai::think;
use crate::battle::{Battle, Event, Reject};
use crate::fx::Fx;
use crate::replay::Command;
use crate::state::*;
use crate::types::Side::{Attacker, Defender};

const RAW: Fx = Fx::from_raw(1);

/// u2 fires on its own at the identified infantry u3, which it has in reach.
fn battery(target: (i32, i32), observer: (i32, i32), ammo: Fx) -> Battle {
    let units = [(Attacker, "reg", observer.0, observer.1), (Attacker, "m2", 24, 8), (Defender, "reg", target.0, target.1)];
    let mut b = mini(&units, [Commander::External, Commander::Manual]);
    edit(&mut b, |s| s.units[1].ammo = ammo);
    b.step();
    assert_eq!(b.s.seen[0][2], 2);
    b
}

/// On an objective, two hexes from the observer: worth exactly 1.5.
fn on_objective(ammo: Fx) -> Option<Mission> {
    let b = battery((21, 18), (21, 20), ammo);
    assert!(b.map().obj_idx.contains(&hex(21, 18)));
    b.s.units[1].mission.clone()
}

/// orders.ts:25 and support.ts:44
#[test]
fn a_round_is_needed_to_take_a_mission() {
    assert_eq!(on_objective(Fx::ONE - RAW), None);
    assert!(on_objective(Fx::ONE).is_some());
    assert!(on_objective(Fx::ONE + RAW).is_some());
}

/// orders.ts:25, for an order from outside
#[test]
fn a_round_is_needed_to_accept_a_fire_order() {
    let mut b = mini(&[(Attacker, "m2", 24, 8)], MANUAL);
    for (ammo, why) in [(Fx::ONE - RAW, Some(Reject::NoAmmo)), (Fx::ONE, None), (Fx::ONE + RAW, None)] {
        edit(&mut b, |s| s.units[0].ammo = ammo);
        let order = Command::Fire { to: hex(24, 14) };
        assert_eq!(b.check(Attacker, "u1", &order), Ok(why));
        assert_eq!(b.apply(Attacker, "u1", &order), Ok(why));
        assert_eq!(b.s.units[0].mission.take().is_some(), why.is_none());
    }
}

/// support.ts:33
#[test]
fn a_round_is_needed_to_begin_the_mission() {
    for (ammo, fires) in [(Fx::ONE - RAW, false), (Fx::ONE, true), (Fx::ONE + RAW, true)] {
        let mut b = mini(&[(Attacker, "m2", 24, 8)], MANUAL);
        let (idx, men, hit) = (hex(24, 14), Fx::ZERO, Default::default());
        edit(&mut b, |s| {
            s.units[0].ammo = ammo;
            s.units[0].mission = Some(Mission { idx, delay: 0, left: 5, started: false, fpf: false, men, obs: false, hit });
        });
        b.step();
        assert_eq!(b.s.units[0].mission.is_some(), fires);
        let events = if fires { vec![Event::Fire { unit: 0, idx }] } else { vec![] };
        assert_eq!(b.take_events(), events);
    }
}

/// support.ts:21: the last three rounds are for targets worth 1.5 or more.
#[test]
fn the_reserve_is_kept_for_urgent_targets() {
    let three = Fx::from_int(3);
    let in_the_open = |ammo| battery((24, 13), (24, 15), ammo).s.units[1].mission.clone(); // Worth 1.
    assert_eq!(in_the_open(three - RAW), None);
    assert!(in_the_open(three).is_some());
    assert!(in_the_open(three + RAW).is_some());
    assert!(on_objective(three - RAW).is_some());
}

/// battle.ts:90
#[test]
fn every_800_losses_are_worth_a_point() {
    let mut b = mini(&[], MANUAL);
    let (one, two) = (Fx::from_int(800), Fx::from_int(1600));
    for (lost, points) in [(one - RAW, 0), (one, 1), (one + RAW, 1), (two - RAW, 1), (two, 2)] {
        edit(&mut b, |s| s.sides[1].lost = lost);
        assert_eq!(b.score()[0], points); // The defender holds every objective.
    }
}

/// support.ts:67: 0.4 rounds an hour make one round in 150 minutes. The sum of the rounded minutes is 46 raw short of it
/// (ADR 0001, decision 1), so the gun has its round a minute later.
#[test]
fn supply_fills_a_round_in_151_minutes() {
    let mut b = mini(&[(Attacker, "m2", 24, 8)], MANUAL);
    assert_eq!(b.nation(Attacker).supply, Fx::ratio(4, 10));
    edit(&mut b, |s| s.units[0].ammo = Fx::ZERO);
    steps(&mut b, 150);
    assert_eq!(b.s.units[0].ammo, Fx::ONE - Fx::from_raw(46));
    b.step();
    assert!(b.s.units[0].ammo >= Fx::ONE);
}

/// ai.ts:59: a battery fires on ghosts only with at most half a round missing. The draw itself shows the threshold, since
/// the numbers drawn are part of the rules.
#[test]
fn ghosts_are_fired_at_with_a_full_load_only() {
    let mut b = mini(&[(Defender, "a76", 24, 20)], MANUAL);
    assert!(b.s.units[0].emplaced);
    let least = Fx::from_int(b.item(0).ammo) - Fx::HALF;
    for (ammo, draws) in [(least - RAW, 0), (least, 1), (least + RAW, 1)] {
        edit(&mut b, |s| s.units[0].ammo = ammo);
        let mut rng = b.s.rng.clone();
        (0..draws).for_each(|_| _ = rng.next_u32());
        think(&b.env, &mut b.s, &mut b.out, 0);
        assert_eq!(b.s.rng, rng);
        assert_eq!(b.take_ai_orders(), []); // There are no ghosts.
    }
}
