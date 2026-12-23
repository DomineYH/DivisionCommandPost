//! The doctrine of a nation moves the built-in AI and nothing else: neither what the rules say to an order nor what
//! comes of it. `scripts/engines.sh` holds the rest of the core to not naming it.

use super::kit::*;
use crate::ai::Doctrine;
use crate::battle::{AiReason, Battle, Event, Reject};
use crate::data::{DataSet, FIXED};
use crate::probe::Matchup;
use crate::replay::Command;
use crate::state::Commander;
use crate::types::Side::{Attacker, Defender};
use crate::types::{MapId, NationId, SIDES, Side};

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
        for x in [&mut a, &mut b] {
            setup.units.iter().for_each(|u| x.set_manual(&u.id, true));
            // The AI assigned targets when the battle was made. Now it has no unit to assign one to.
            SIDES.into_iter().for_each(|side| x.set_commander(side, commander));
        }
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

/// `FIXED` with nothing found of any nation but how the attacker (ROK) and the defender (KPA) infiltrate.
macro_rules! infiltration {
    ($attacker:expr, $defender:expr) => {{
        const NONE: Doctrine = Doctrine::new(None, None, None, None, None, None);
        const ROK: Doctrine = Doctrine::new(None, $attacker, None, None, None, None);
        const KPA: Doctrine = Doctrine::new(None, $defender, None, None, None, None);
        static DATA: DataSet = DataSet { doctrine: &[ROK, KPA, NONE, NONE], ..FIXED };
        &DATA
    }};
}
pub(super) static INFILTRATING: &DataSet = infiltration!(Some(2), None);

/// Ten hours between two built-in AIs, once without a finding and once under `data`: whether the states ever differ, and
/// how often each battle has the reason to infiltrate.
fn beside_no_finding(data: &'static DataSet) -> (bool, [usize; 2]) {
    let setup = Matchup { map: MapId::Dabu, nations: [NationId::Rok, NationId::Kpa], seed: 12345, commanders: [Commander::Builtin; 2] };
    let setup = setup.auto(&FIXED, 100);
    let mut pair = [infiltration!(None, None), data].map(|data| Battle::new(data, &setup).unwrap());
    let mut differ = pair[0].s != pair[1].s;
    for _ in 0..600 {
        pair.iter_mut().for_each(Battle::step);
        differ |= pair[0].s != pair[1].s;
    }
    (differ, pair.map(|mut b| b.take_ai_orders().iter().filter(|o| o.reason == AiReason::Infiltrate).count()))
}

#[test]
fn an_attacker_of_the_high_grade_infiltrates() {
    let (differ, [without, with]) = beside_no_finding(INFILTRATING);
    assert!(differ && without == 0 && with > 0, "{differ} {without} {with}");
}

#[test]
fn a_lower_grade_or_a_defender_of_the_high_grade_fights_as_without_a_finding() {
    for data in [infiltration!(Some(0), None), infiltration!(Some(1), None), infiltration!(None, Some(2))] {
        assert_eq!(beside_no_finding(data), (false, [0, 0]));
    }
}
