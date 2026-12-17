//! The decisions on what a side may know, from `src/engine/decisions.test.ts`.

use super::kit::*;
use crate::battle::{Battle, Reject};
use crate::fx::Fx;
use crate::hex::dist;
use crate::replay::Command;
use crate::state::*;
use crate::types::SIDES;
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
fn d3_unit_losses_follow_strength_and_rout_bonus() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 12)], MANUAL); // Adjacent: they skirmish every minute.
    edit(&mut b, |s| s.units[1].str = Fx::from_int(13));
    let mut losses = 0;
    while b.s.units[1].alive {
        assert!(b.minute() < 120);
        let before = b.s.units[1].lost;
        b.step();
        let e = &b.s.units[1];
        if e.lost > before {
            assert!(e.hit_at == b.s.t || !e.alive);
            losses += 1;
        }
    }
    assert!(losses > 0);
    let (o, e) = (&b.s.units[0], &b.s.units[1]);
    // Counted in halves of a percent of the men: a whole share for strength lost, half of it for what the rout left.
    let gone = Fx::from_int(13) - e.str;
    let men = |u: UnitIx| b.item(u).men as i64;
    let near = |lost: Fx, halves: Fx, men: i64| (lost.raw() * 200 - halves.raw() * men).abs() <= 200 * 2 * losses;
    assert!(near(e.lost, gone.mul_int(2) + e.str, men(1)));
    assert!(near(o.lost, (Fx::from_int(100) - o.str).mul_int(2), men(0)));
    for side in SIDES {
        let sum = b.s.units.iter().filter(|u| u.side == side).fold(Fx::ZERO, |sum, u| sum + u.lost);
        assert_eq!(sum, b.s.sides[side as usize].lost);
    }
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
fn d2_attack_goes_toward_not_to_the_real_position() {
    let mut b = scouted();
    edit(&mut b, |s| put(s, 2, 40, 5)); // The ledger still has it at (24, 11).
    assert_eq!(b.apply(Attacker, "u1", &attack("u2", hex(24, 11))), Ok(None));
    steps(&mut b, 20); // A hex takes some 13 minutes.
    let u = &b.s.units[0];
    assert!(matches!(u.order, Some(Order::Attack { tid: 1, toward, .. }) if toward == hex(24, 11)), "{:?}", u.order);
    assert!(dist(b.map(), u.idx.unwrap() as usize, hex(24, 11) as usize) <= 1);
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

#[test]
fn d2b_retreat_direction_uses_known_enemies_only() {
    let retreat_to = |q, r| {
        // In fog units see one hex: u2 sees the adjacent u1, but not u3 two hexes behind.
        let mut b = mini(&[(Attacker, "reg", 24, 10), (Defender, "reg", 24, 11), (Attacker, "reg", q, r)], MANUAL);
        edit(&mut b, |s| {
            fog(s);
            s.units[1].org = Fx::from_int(10);
        });
        b.step();
        assert_eq!(b.s.seen[1][2], 0);
        assert_eq!(b.apply(Attacker, "u1", &attack("u2", hex(24, 11))), Ok(None));
        b.step();
        assert_eq!(b.s.units[1].retreat_at, 8);
        b.s.units[1].idx
    };
    assert_eq!(retreat_to(24, 13), retreat_to(2, 4));
}

// C3: what a side knows is what it saw at the start of the minute, whatever the assaults and retreats of that minute did.

/// In fog u1 attacks u2. u4 is a battery that fires on its own, u5 one under manual command, u6 infantry to be moved.
const C3_UNITS: [Put; 6] = [
    (Attacker, "reg", 24, 10),
    (Defender, "reg", 24, 11),
    (Attacker, "reg", 2, 4),
    (Attacker, "m2", 24, 3),
    (Attacker, "m2", 30, 3),
    (Attacker, "reg", 21, 12),
];

fn c3_battle() -> Battle {
    let mut b = mini(&C3_UNITS, [Commander::External, Commander::Manual]);
    b.set_manual("u5", true);
    b
}

/// Two minutes of it: the assault, the retreat of u2 if its organization is low, and the choice of a target for u4.
fn c3_world(org: i32) -> Battle {
    let mut b = c3_battle();
    edit(&mut b, |s| {
        fog(s);
        s.units[1].org = Fx::from_int(org);
        s.units[3].cool = 2;
    });
    b.step();
    assert_eq!(b.apply(Attacker, "u1", &attack("u2", hex(24, 11))), Ok(None));
    b.step();
    b
}

#[test]
fn c3_auto_fire_targets_the_last_seen_hex_in_both_worlds() {
    let (fled, held) = (c3_world(10), c3_world(60));
    assert_eq!(fled.s.units[1].retreat_at, 8);
    assert_ne!(fled.s.units[1].idx, Some(hex(24, 11)));
    assert_eq!(held.s.units[1].idx, Some(hex(24, 11)));
    let mission = |b| attacker_view(b).units.into_iter().find(|u| u.unit == 3).unwrap().mission;
    assert_eq!(mission(&fled), mission(&held));
    assert_eq!(mission(&fled).unwrap().idx, hex(24, 11));
}

#[test]
fn c3_hidden_position_and_death_do_not_change_decisions() {
    let mut s = c3_world(10).s;
    let y = s.units[1].idx.unwrap();
    assert_eq!(s.seen[0][1], 2); // Seen at (24, 11) at the start of the minute.
    // Without the rules that would let the attacker see u2 again: tracking after contact, and exposure by firing.
    (s.units[1].id_until, s.units[1].fired_at) = (-4, -396);
    let world = |change: fn(&mut State)| {
        let mut b = c3_battle();
        edit(&mut b, |x| {
            *x = s.clone();
            change(x);
        });
        b
    };
    let mut worlds = [world(|_| {}), world(|s| put(s, 2, 24, 14)), world(|s| s.units[1].alive = false)];
    let hidden = worlds.each_ref().map(|b| (b.s.units[1].idx.unwrap(), b.s.units[1].alive));
    assert_eq!(hidden, [(y, true), (hex(24, 14), true), (y, false)]);
    assert_ne!(y, hex(24, 14));

    let same = |x: [(Vec<Option<Reject>>, View); 3]| {
        assert_eq!(x[1], x[0]);
        assert_eq!(x[2], x[0]);
    };
    same(worlds.each_mut().map(|b| {
        let mut answers = Vec::new();
        for (unit, cmd) in [("u5", Command::Fire { to: y }), ("u6", Command::Move { to: hex(27, 12) })] {
            answers.push(b.check(Attacker, unit, &cmd).unwrap());
            answers.push(b.apply(Attacker, unit, &cmd).unwrap());
        }
        (answers, attacker_view(b))
    }));
    let mut compared = 0;
    for _ in 0..30 {
        let views = worlds.each_mut().map(|b| {
            b.step();
            attacker_view(b)
        });
        if views.iter().any(|v| v.seen != views[0].seen) {
            break; // In contact again: from here they do see different things.
        }
        same(views.map(|v| (Vec::new(), v)));
        compared += 1;
    }
    assert!(compared > 3);
}
