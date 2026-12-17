//! The decisions on what a side may know, from `src/engine/decisions.test.ts`.

use super::kit::*;
use crate::battle::{Battle, Reject};
use crate::replay::Command;
use crate::state::*;
use crate::types::Side::{Attacker, Defender};

/// Level at which the attacker observes unit number `n`.
fn seen(b: &Battle, n: usize) -> u8 {
    b.s.seen[0][n - 1]
}

fn attack(target: &str, toward: Hex) -> Command {
    Command::Attack { target: target.into(), toward }
}

fn scouted() -> Battle {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 11)], MANUAL);
    b.step();
    b
}

#[test]
fn d1_lost_contact_becomes_a_ghost_and_stays() {
    let mut b = scouted();
    assert_eq!(b.s.seen[0], [0, 2, 0, 0]);
    edit(&mut b, |s| put(s, 1, 24, 20)); // The observer leaves: neither the enemy nor the hex is visible.
    b.step();
    assert_eq!(seen(&b, 2), 0);
    let ghost = [Ghost { idx: hex(24, 11), t: 4 }];
    assert_eq!(b.s.ghosts[0], ghost);
    edit(&mut b, |s| s.units[1].alive = false); // Routed where nobody sees it.
    steps(&mut b, 3);
    assert_eq!(b.s.ghosts[0], ghost);
    edit(&mut b, |s| {
        s.units[1].alive = true;
        put(s, 2, 24, 18); // Seen again in another hex.
    });
    b.step();
    assert_eq!(seen(&b, 2), 2);
    assert_eq!(b.s.ghosts[0], ghost);
}

#[test]
fn d1_ghost_goes_after_90_minutes_or_when_its_hex_is_seen() {
    let leave = |s: &mut State| {
        put(s, 1, 24, 20);
        put(s, 2, 30, 26);
    };
    let mut b = scouted();
    edit(&mut b, leave);
    steps(&mut b, 90); // Minute 91: last seen 90 minutes ago.
    assert_eq!(b.s.ghosts[0], [Ghost { idx: hex(24, 11), t: 4 }]);
    b.step();
    assert_eq!(b.s.ghosts[0], []);

    let mut c = scouted();
    edit(&mut c, leave);
    steps(&mut c, 5);
    assert_eq!(c.s.ghosts[0].len(), 1);
    edit(&mut c, |s| put(s, 1, 24, 13)); // The hex is visible again, without the enemy.
    c.step();
    assert!(c.s.vis[0][hex(24, 11) as usize]);
    assert_eq!(c.s.ghosts[0], []);
}

#[test]
fn u1_identification_lasts_only_while_tracked() {
    let mut b = mini(&[(Attacker, "reg", 24, 12), (Defender, "reg", 24, 10)], MANUAL);
    b.step();
    assert_eq!(seen(&b, 2), 2); // Two hexes: identified.
    let mut look_from = |r: i32| {
        edit(&mut b, |s| put(s, 1, 24, r));
        b.step();
        seen(&b, 2)
    };
    assert_eq!(look_from(13), 2); // Three hexes, but tracked without a break.
    assert_eq!(look_from(20), 0);
    assert_eq!(look_from(13), 1); // Same hex, same distance, but a new contact.
}

#[test]
fn d2_attack_is_accepted_by_own_unit_branch_and_path_only() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 11), (Attacker, "m2", 22, 16)], MANUAL);
    b.step();
    edit(&mut b, |s| {
        put(s, 2, 40, 5);
        s.units[1].alive = false; // Routed where nobody sees it.
    });
    let check = |unit, target| b.check(Attacker, unit, &attack(target, hex(24, 11))).unwrap();
    assert_eq!(check("u1", "u2"), None);
    assert_eq!(check("u3", "u2"), Some(Reject::CannotAttack)); // Artillery does not assault.
    assert_eq!(check("u1", "u4"), Some(Reject::CannotAttack)); // Own side.
}

#[test]
fn d2_aim_moves_toward_and_null_turns_it_into_a_move() {
    let mut b = scouted();
    assert_eq!(b.apply(Attacker, "u1", &attack("u2", hex(24, 11))), Ok(None));
    assert_eq!(b.aim("u1", Some(hex(24, 9))), Ok(true));
    assert_eq!(b.aim("u1", Some(hex(24, 9))), Ok(false));
    assert!(matches!(b.s.units[0].order, Some(Order::Attack { toward, .. }) if toward == hex(24, 9)));
    assert_eq!(b.aim("u1", None), Ok(true));
    assert_eq!(b.s.units[0].order, Some(Order::Move { dest: hex(24, 9) }));
    assert_eq!(b.aim("u1", Some(hex(24, 8))), Ok(false)); // Not attacking any more.
}
