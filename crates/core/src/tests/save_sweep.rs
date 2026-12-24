//! Restoring over whole ranges. It accepts every state that a battle holds, and a damaged save that it accepts must also be
//! playable: no number in it may make the rules panic later.

use super::kit::{MANUAL, edit, hex, mini, steps};
use super::movement::{blocked, march};
use super::save::battle;
use crate::battle::Battle;
use crate::data::{FIXED, SHIPPED};
use crate::probe::Matchup;
use crate::replay::Command;
use crate::save::read;
use crate::state::{Commander, Unit};
use crate::types::{MapId, NationId, SIDES, Side::Attacker};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::thread;

const MINUTES: usize = 12;
const EXTREMES: [&[u8]; 6] = [
    &i32::MIN.to_le_bytes(),
    &i32::MAX.to_le_bytes(),
    &(-1i32).to_le_bytes(),
    &0i32.to_le_bytes(),
    &i64::MIN.to_le_bytes(),
    &i64::MAX.to_le_bytes(),
];

#[test]
fn a_damaged_save_that_is_restored_can_be_played() {
    let panics: Vec<String> = EXTREMES.map(|x| thread::spawn(|| sweep(x))).into_iter().flat_map(|t| t.join().unwrap()).collect();
    assert!(panics.is_empty(), "{panics:#?}");
}

/// Writes `x` over every byte position, one at a time, and plays the copies that are restored. Gives those that panicked.
/// `read` is what `Battle::restore` accepts by; the battle around it is reused because building its map takes most of the
/// time.
fn sweep(x: &[u8]) -> Vec<String> {
    let mut b = battle();
    let bytes = b.save();
    let (mut played, mut panics) = (0, Vec::new());
    for at in 0..=bytes.len() - x.len() {
        let mut copy = bytes.clone();
        copy[at..at + x.len()].copy_from_slice(x);
        if copy == bytes {
            continue;
        }
        let Ok(restored) = read(&b.env, &copy) else { continue };
        for mode in [Commander::Manual, Commander::Builtin] {
            edit(&mut b, |s| *s = restored.clone());
            let play = || {
                SIDES.into_iter().for_each(|side| b.set_commander(side, mode));
                steps(&mut b, MINUTES);
            };
            if catch_unwind(AssertUnwindSafe(play)).is_err() {
                panics.push(format!("byte {at} = {x:02x?}, {mode:?}"));
            }
            played += 1;
        }
    }
    assert!(played > 0, "{x:02x?}: no copy was restored");
    panics
}

/// Every minute of battles on both sets of data. Each thing that `read` holds to a range has to happen in them.
#[test]
fn every_minute_of_a_battle_is_restored() {
    use NationId::{Kpa, Pva, Rok};
    for (data, map, nations, seed, minutes) in [(&FIXED, MapId::Dabu, [Rok, Kpa], 1, 90), (SHIPPED, MapId::Baek, [Pva, Rok], 3, 300)] {
        let setup = Matchup { map, nations, seed, commanders: [Commander::Builtin; 2] }.auto(data, 160);
        let mut b = Battle::new(data, &setup).unwrap();
        // Minutes with a unit limbering, emplacing, on a step, waiting to fire, with a patrol out, exposed by its fire,
        // identified by a patrol just now.
        let mut met = [0; 7];
        restores(&b);
        while b.minute() < minutes {
            b.step();
            restores(&b);
            let any = |f: &dyn Fn(&Unit) -> bool| b.s.units.iter().any(f) as i32;
            let now = [
                any(&|u| u.delay > 0),
                any(&|u| u.setup_left > 0),
                any(&|u| u.next.is_some()),
                any(&|u| u.mission.as_ref().is_some_and(|m| m.delay > 0)),
                any(&|u| u.patrol.is_some()),
                any(&|u| u.reveal_until > b.s.t),
                any(&|u| u.id_until == b.s.t + 120),
            ];
            met.iter_mut().zip(now).for_each(|(n, on)| *n += on);
        }
        assert!(met.iter().all(|n| *n > 0), "{map:?}: {met:?}");
    }
    // An ambush is staged: it takes an enemy that has come beside the march since the last observation.
    let mut b = blocked(march());
    b.step();
    assert_eq!(b.s.units[1].id_until, 4 + 120);
    restores(&b);
    // Right after the inputs, limbering, a mission and a patrol have their longest time before them.
    let mut b = mini(&[(Attacker, "m2", 24, 5), (Attacker, "m2", 22, 5), (Attacker, "rec", 24, 8)], MANUAL);
    let orders = [("u1", Command::Move { to: hex(24, 8) }), ("u2", Command::Fire { to: hex(22, 20) }), ("u3", Command::Patrol { to: hex(24, 16) })];
    orders.iter().for_each(|(unit, c)| assert_eq!(b.apply(Attacker, unit, c), Ok(None)));
    let u = &b.s.units;
    assert_eq!((u[0].delay, u[1].mission.as_ref().unwrap().delay, u[2].patrol.as_ref().unwrap().eta), (20, 6, 320));
    restores(&b);
}

fn restores(b: &Battle) {
    let back = read(&b.env, &b.save()).unwrap_or_else(|e| panic!("minute {}: {e:?}", b.minute()));
    assert!(back == b.s, "minute {}", b.minute());
}
