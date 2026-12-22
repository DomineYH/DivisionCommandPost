//! The doctrine of a nation moves the built-in AI and nothing else: neither what the rules say to an order nor what
//! comes of it. `scripts/engines.sh` holds the rest of the core to not naming it.

use super::kit::*;
use crate::ai::Doctrine;
use crate::battle::{Battle, Event, Reject};
use crate::data::{DataSet, FIXED};
use crate::probe::Matchup;
use crate::replay::Command;
use crate::state::Commander;
use crate::types::Side::{Attacker, Defender};
use crate::types::{MapId, NationId, Side};

/// `FIXED` with another doctrine in every field, its nations being the same.
static OTHER: DataSet = DataSet { doctrine: &[HIGH; 4], ..FIXED };
const HIGH: Doctrine = Doctrine::new(Some(2), Some(2), Some(2), Some(45), Some(9), Some(2));

/// Orders of every kind and one that the rules refuse, by day (from six o'clock) and after dusk (minute 840).
fn orders(minute: i32) -> Vec<(Side, &'static str, Command)> {
    let attack = |target: &str, q, r| Command::Attack { target: target.into(), toward: hex(q, r) };
    match minute {
        0 => vec![
            (Attacker, "u2", Command::Move { to: hex(26, 5) }),
            (Attacker, "u3", attack("u24", 23, 8)),
            (Attacker, "u11", Command::Fire { to: hex(23, 8) }),
            (Attacker, "u11", Command::Fire { to: hex(38, 28) }),
            (Attacker, "u16", Command::Patrol { to: hex(26, 6) }),
            (Defender, "u32", Command::Fire { to: hex(23, 5) }),
        ],
        2 => vec![(Attacker, "u2", Command::Stop)],
        // They arrive in the dark.
        760 => vec![(Attacker, "u8", attack("u29", 20, 7)), (Attacker, "u5", attack("u31", 26, 7))],
        850 => vec![
            (Attacker, "u9", attack("u24", 23, 8)),
            (Attacker, "u13", Command::Fire { to: hex(26, 7) }),
            (Attacker, "u17", Command::Patrol { to: hex(24, 5) }),
            (Defender, "u28", Command::Move { to: hex(26, 8) }),
            (Defender, "u28", Command::Stop),
        ],
        _ => vec![],
    }
}

struct Pair {
    /// The first minute in which the two battles differ.
    differ: Option<i32>,
    replies: Vec<Option<Reject>>,
    /// With their minutes, up to the first difference.
    events: Vec<(i32, Event)>,
}

/// The same battle under both doctrines. After every minute the states are compared as bytes, without the head, which has
/// the hash of the data. With `manual`, every unit is taken out of the hands of its commander.
fn play(commander: Commander, manual: bool) -> Pair {
    let nations = [NationId::Rok, NationId::Kpa];
    let setup = Matchup { map: MapId::Dabu, nations, seed: 12345, commanders: [commander; 2] }.auto(&FIXED, 100);
    let [mut a, mut b] = [&FIXED, &OTHER].map(|data| Battle::new(data, &setup).unwrap());
    assert_ne!(a.hash(), b.hash());
    if manual {
        setup.units.iter().for_each(|u| [&mut a, &mut b].into_iter().for_each(|x| x.set_manual(&u.id, true)));
    }
    let mut pair = Pair { differ: None, replies: Vec::new(), events: Vec::new() };
    for minute in 0..960 {
        for (side, unit, c) in orders(minute) {
            let why = a.check(side, unit, &c).unwrap();
            assert_eq!(b.check(side, unit, &c), Ok(why), "{minute} {unit} {c:?}");
            assert_eq!([a.apply(side, unit, &c), b.apply(side, unit, &c)], [Ok(why); 2], "{minute} {unit} {c:?}");
            pair.replies.push(why);
        }
        a.step();
        b.step();
        let events = a.take_events();
        if bytes(&a.s) != bytes(&b.s) || events != b.take_events() || a.take_ai_orders() != b.take_ai_orders() {
            pair.differ = Some(minute + 1);
            break;
        }
        pair.events.extend(events.into_iter().map(|e| (minute + 1, e)));
    }
    pair
}

fn is_the_same_battle(commander: Commander, manual: bool) {
    let pair = play(commander, manual);
    assert_eq!(pair.differ, None);
    let refused: Vec<_> = pair.replies.iter().enumerate().filter_map(|(i, why)| why.map(|why| (i, why))).collect();
    assert_eq!((pair.replies.len(), refused), (14, vec![(3, Reject::OutOfRange)]));
    // There was fighting by day and by night for a doctrine to show in.
    let assaults: Vec<i32> = pair.events.iter().filter(|(_, e)| matches!(e, Event::Assault { .. })).map(|(m, _)| *m).collect();
    assert!(assaults.iter().any(|&m| m < 840) && assaults.iter().any(|&m| m > 840), "{assaults:?}");
}

#[test]
fn a_player_meets_the_same_battle_under_any_doctrine() {
    is_the_same_battle(Commander::Manual, false);
}

#[test]
fn an_external_commander_meets_the_same_battle_under_any_doctrine() {
    is_the_same_battle(Commander::External, false);
}

/// All of them, since the units left to the AI would fight otherwise and change what the others meet.
#[test]
fn units_under_manual_command_of_the_built_in_ai_meet_the_same_battle_under_any_doctrine() {
    is_the_same_battle(Commander::Builtin, true);
}

/// Without this the tests above would pass for a doctrine that nobody reads.
#[test]
fn the_built_in_ai_fights_otherwise_under_another_doctrine() {
    assert!(play(Commander::Builtin, false).differ.is_some());
}
