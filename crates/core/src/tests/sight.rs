//! What each side has been shown of the enemy, by hand. `tests/parity.rs` compares it with the TypeScript one.

use super::kit::*;
use crate::battle::Battle;
use crate::data::FIXED;
use crate::fx::Fx;
use crate::replay::Command;
use crate::sight::refresh;
use crate::state::*;
use crate::types::MapId;
use crate::types::Side::{Attacker, Defender};

/// Shows the units in `seen` at each minute, each time as of the one before.
fn shown(times: &[(i32, &[(UnitIx, Hex)])]) -> Sight {
    let (mut sight, mut last) = (Sight::default(), 0);
    for (minute, seen) in times {
        let now = minute * 4;
        let mem: Vec<_> = seen.iter().map(|&(unit, idx)| (unit, Mem { idx, t: now, ident: None })).collect();
        refresh(&mut sight, mem.iter().map(|(unit, c)| (*unit, c)), &[false; 44 * 30], last, now);
        last = now;
    }
    sight
}

fn contact(unit: UnitIx, no: ContactNo, idx: Hex) -> Contact {
    Contact { unit, no, idx, ident: None }
}

/// The same battle shown every minute and every other minute. A unit that is out of sight between two times is the same
/// contact only to the side that was not shown anything then.
#[test]
fn numbers_and_ghosts_go_by_the_times_of_showing() {
    let (a, b, c) = (0, 1, 2);
    let start: (i32, &[_]) = (0, &[(a, hex(10, 3))]);
    let end: (i32, &[_]) = (2, &[(a, hex(11, 3)), (c, hex(12, 3))]);

    let every = shown(&[start, (1, &[(b, hex(18, 3))]), end]);
    assert_eq!(every.contacts, [contact(a, 3, hex(11, 3)), contact(c, 4, hex(12, 3))]);
    assert_eq!(every.ghosts, [Ghost { idx: hex(10, 3), t: 0 }, Ghost { idx: hex(18, 3), t: 4 }]);
    assert_eq!(every.issued, 4);

    let other = shown(&[start, end]);
    assert_eq!(other.contacts, [contact(a, 1, hex(11, 3)), contact(c, 2, hex(12, 3))]);
    assert_eq!(other.ghosts, []);
    assert_eq!(other.issued, 2);
}

#[test]
fn a_ghost_is_as_old_as_the_last_time_it_was_shown() {
    let at = hex(14, 15);
    let sight = shown(&[(10, &[(0, at)]), (20, &[(0, at)]), (30, &[])]);
    assert_eq!((sight.contacts, sight.ghosts), (vec![], vec![Ghost { idx: at, t: 80 }]));
}

fn assert_restores(b: &Battle) {
    let back = Battle::restore(&FIXED, MapId::Baek, &b.save()).unwrap();
    assert_eq!(back.s, b.s);
}

/// Units see one hex. `u2` has 799 losses behind it, all of them seen.
fn foggy(units: &[Put]) -> Battle {
    let mut b = mini(units, MANUAL);
    edit(&mut b, |s| {
        fog(s);
        s.units[1].lost = Fx::from_int(799);
        s.sides[1].lost = Fx::from_int(799);
        s.sight[0].seen_loss = Fx::from_int(799);
    });
    b
}

/// Both sides are shown something before the first minute. After that only a minute that is played changes it: not an
/// order, not a refused one, not reading, not the empty minutes after the end.
#[test]
fn only_a_minute_that_is_played_changes_what_is_shown() {
    let mut b = mini(&[(Attacker, "reg", 24, 12), (Defender, "reg", 24, 11)], MANUAL);
    assert_eq!(b.s.sight.each_ref().map(|x| (x.contacts.len(), x.issued)), [(1, 1), (1, 1)]);
    b.step();
    let shown = b.s.sight.clone();
    let attack = Command::Attack { target: "u2".into(), toward: hex(24, 11) };
    assert_eq!(b.check(Attacker, "u1", &attack), Ok(None));
    assert_eq!(b.apply(Attacker, "u1", &attack), Ok(None));
    assert!(b.apply(Attacker, "u2", &attack).unwrap().is_some());
    b.aim("u1", Some(hex(24, 10))).unwrap();
    b.aim("u1", None).unwrap();
    b.set_commander(Attacker, Commander::Builtin);
    b.set_manual("u1", true);
    b.save();
    assert_eq!(b.s.sight, shown);

    // The ledger is emptied, so that a refresh would show.
    edit(&mut b, |s| {
        s.phase = Phase::End;
        s.mem = Default::default();
        s.seen.iter_mut().for_each(|x| x.fill(0));
        put(s, 2, 30, 20);
    });
    b.step();
    assert_eq!(b.s.sight, shown);
    edit(&mut b, |s| s.phase = Phase::Run);
    b.step();
    assert_eq!(b.s.sight[0].contacts[0].idx, hex(30, 20));
}

/// The target of an assault falls back out of sight in the same minute. It stays a contact under its number in the hex
/// where it was observed.
#[test]
fn a_retreat_out_of_sight_leaves_the_contact_where_it_was_observed() {
    let mut b = foggy(&[(Attacker, "reg", 24, 10), (Defender, "reg", 24, 11)]);
    edit(&mut b, |s| (s.units[1].org, s.units[1].ent) = (Fx::from_int(10), 540));
    let attack = Command::Attack { target: "u2".into(), toward: hex(24, 11) };
    assert_eq!(b.apply(Attacker, "u1", &attack), Ok(None));
    b.step();
    let real = b.s.units[1].idx.unwrap();
    assert!(b.s.units[1].alive && real != hex(24, 11) && !b.s.vis[0][real as usize]);
    let shown = &b.s.sight[0];
    assert_eq!(shown.contacts.iter().map(|c| (c.unit, c.no, c.idx)).collect::<Vec<_>>(), [(1, 1, hex(24, 11))]);
    assert_eq!(shown.contacts[0].ident, b.s.mem[0].get(&1).unwrap().ident);
    assert!(shown.seen_loss > Fx::from_int(799));
    assert_restores(&b);
}

/// F-2 of `fog.boundary.test.ts`: unobserved fire on a unit that left the side's sight in this minute.
#[test]
fn losses_of_a_unit_out_of_sight_are_not_counted() {
    let mut b = foggy(&[(Attacker, "reg", 24, 10), (Defender, "reg", 24, 11), (Attacker, "m3", 24, 5)]);
    assert_eq!(b.s.sight[0].contacts.len(), 1);
    edit(&mut b, |s| {
        put(s, 2, 24, 13);
        let at = hex(24, 13);
        let mission = Mission { idx: at, delay: 0, left: 5, started: false, fpf: false, men: Fx::ZERO, obs: false, hit: Default::default() };
        (s.units[2].emplaced, s.units[2].mission) = (true, Some(mission));
    });
    b.step();
    assert!(b.s.units[1].lost > Fx::from_int(799));
    assert_eq!(b.s.seen[0][1], 0);
    assert_eq!(b.s.sight[0].seen_loss, Fx::from_int(799));
    assert_eq!(b.view(Attacker).score[0].enemy_losses, 0);
    // It left a hex that the side still sees, so there is no ghost.
    assert_eq!((b.s.sight[0].contacts.len(), b.s.sight[0].ghosts.len()), (0, 0));
    assert_restores(&b);
}

/// The other F-2: a unit first observed and then routed in one minute was never shown, but its losses were seen.
#[test]
fn losses_of_a_unit_spotted_and_routed_in_one_minute_are_counted() {
    let mut b = foggy(&[(Attacker, "reg", 24, 10), (Defender, "reg", 24, 13)]);
    assert_eq!(b.s.sight[0].contacts.len(), 0);
    edit(&mut b, |s| {
        put(s, 2, 24, 11);
        (s.units[1].str, s.units[1].org) = (Fx::ratio(1201, 100), Fx::from_int(30));
        s.units[0].order = Some(Order::Attack { tid: 1, since: 0, on: false, toward: hex(24, 11), ai: false });
    });
    b.step();
    assert!(!b.s.units[1].alive && b.s.seen[0][1] > 0);
    let shown = &b.s.sight[0];
    assert_eq!((shown.contacts.len(), shown.issued, shown.ghosts.len()), (0, 0, 0));
    assert!(shown.seen_loss >= Fx::from_int(800));
    assert_eq!(shown.seen_loss, b.s.sides[1].lost);
    assert_eq!(b.view(Attacker).score[0].enemy_losses, 1);
    assert_restores(&b);
}
