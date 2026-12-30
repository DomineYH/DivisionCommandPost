//! Running into the enemy on the march, from `src/engine/move.ts:55-63` and `spotNow` (`vision.ts:44`).

use super::kit::*;
use crate::battle::{Battle, Event, Out};
use crate::coef::TICKS_PER_MIN;
use crate::hex::dist;
use crate::movement::move_units;
use crate::path::hex_minutes;
use crate::replay::Command;
use crate::rng::Rng;
use crate::state::*;
use crate::types::SIDES;
use crate::types::Side::{Attacker, Defender};
use crate::units::{alive, at, own};

const HERE: (i32, i32) = (24, 12);
const THERE: (i32, i32) = (24, 11);

/// `u1` is about to enter the hex of `u2`, which its side observes.
fn blocked(order: Order) -> Battle {
    let mut b = mini(&[(Attacker, "reg", HERE.0, HERE.1), (Defender, "reg", 24, 2)], MANUAL);
    b.step();
    edit(&mut b, |s| {
        put(s, 2, THERE.0, THERE.1);
        s.units[0].path = vec![hex(THERE.0, THERE.1), hex(24, 10)];
        s.units[0].order = Some(order);
        s.seen[0][1] = 1;
        s.mem[0].set(1, Mem { idx: hex(THERE.0, THERE.1), t: s.t, ident: None });
    });
    b
}

fn march() -> Order {
    Order::Move { dest: hex(24, 10) }
}

fn attack() -> Order {
    Order::Attack { tid: 1, since: 0, on: false, toward: hex(24, 10), ai: false }
}

fn tick(b: &mut Battle) -> Vec<Event> {
    move_units(&b.env, &mut b.s, &mut b.out);
    std::mem::take(&mut b.out).events
}

/// The march ends where it is and nothing happens to anyone; an attack stays ordered.
#[test]
fn an_enemy_in_the_way_ends_the_march() {
    for order in [march(), attack()] {
        let mut b = blocked(order.clone());
        let mut want = b.s.clone();
        want.units[0].path.clear();
        want.units[0].order = (order == attack()).then_some(order);
        assert_eq!(tick(&mut b), []);
        assert_eq!(b.s, want);
    }
}

/// The objective on White Horse Hill, which the defender holds at the start, and hexes on two sides of it.
fn hill(b: &Battle) -> [Hex; 3] {
    let m = &b.env.map;
    let top = m.obj_idx[0];
    [top, m.nb[top as usize][0], m.nb[top as usize][3]]
}

/// `u2` gets to the objective while `u1` is on the way there, with one more hex to go. In fog, so that neither saw the other.
#[test]
fn an_enemy_who_got_there_first_ends_the_march_before_its_hex() {
    let attack = |toward| Order::Attack { tid: 1, since: 0, on: false, toward, ai: false };
    for order in [|dest| Order::Move { dest }, attack] {
        let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 2)], MANUAL);
        let [top, from, beyond] = hill(&b);
        let order = order(beyond);
        edit(&mut b, |s| {
            fog(s);
            s.units[0].idx = Some(from);
            s.units[0].path = vec![top, beyond];
            s.units[0].order = Some(order.clone());
        });
        b.step();
        assert_eq!(b.s.units[0].next, Some(top));
        edit(&mut b, |s| s.units[1].idx = Some(top));
        assert_eq!((b.s.seen[0][1], b.s.seen[1][0]), (0, 0));
        while b.s.units[0].next.is_some() {
            assert_eq!(tick(&mut b), []);
        }
        let u1 = &b.s.units[0];
        assert_eq!((u1.idx, &u1.path[..], (u1.step_el, u1.step_ticks)), (Some(from), &[][..], (0, 0)));
        assert_eq!((b.s.seen[0][1], b.s.seen[1][0]), (2, 2));
        assert_eq!(b.s.obj_owner[0], Defender);
        let attacks = matches!(order, Order::Attack { .. });
        assert_eq!(u1.order, attacks.then_some(order));
        b.step();
        assert_eq!(matches!(b.s.units[0].order, Some(Order::Attack { tid: 1, on: true, .. })), attacks);
    }
}

/// `u1` stands on the objective, which the defender still holds, when `u2` gets to the next hex first.
#[test]
fn a_unit_that_is_kept_out_does_not_capture_where_it_stands() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 2)], MANUAL);
    let [top, _, beyond] = hill(&b);
    edit(&mut b, |s| {
        s.units[0].idx = Some(top);
        s.units[0].path = vec![beyond];
        s.units[0].order = Some(Order::Move { dest: beyond });
    });
    tick(&mut b);
    assert_eq!((b.s.units[0].next, b.s.obj_owner[0]), (Some(beyond), Defender));
    edit(&mut b, |s| s.units[1].idx = Some(beyond));
    while b.s.units[0].next.is_some() {
        assert_eq!(tick(&mut b), []);
    }
    assert_eq!((b.s.units[0].idx, b.s.obj_owner[0]), (Some(top), Defender));
}

/// Neither when the step begins nor when it ends.
#[test]
fn a_routed_enemy_keeps_nobody_out_of_its_hex() {
    let mut b = blocked(march());
    edit(&mut b, |s| s.units[1].alive = false);
    let there = Some(hex(THERE.0, THERE.1));
    tick(&mut b);
    assert_eq!(b.s.units[0].next, there);
    while b.s.units[0].next.is_some() {
        tick(&mut b);
    }
    assert_eq!(b.s.units[0].idx, there);
}

#[test]
fn of_two_enemies_who_arrive_in_the_same_tick_the_first_by_number_enters() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 2)], MANUAL);
    let [top, one, two] = hill(&b);
    edit(&mut b, |s| {
        for (unit, from) in s.units.iter_mut().zip([one, two]) {
            unit.idx = Some(from);
            unit.path = vec![top];
            unit.order = Some(Order::Move { dest: top });
        }
    });
    tick(&mut b);
    edit(&mut b, |s| s.units[..2].iter_mut().for_each(|u| u.step_ticks = 2));
    assert_eq!(tick(&mut b), [Event::Capture { obj: 0, side: Attacker }]);
    let end = |u: &Unit| (u.idx, u.next, u.path.len(), u.order.clone());
    assert_eq!(end(&b.s.units[0]), (Some(top), None, 0, None));
    assert_eq!(end(&b.s.units[1]), (Some(two), None, 0, None));
}

#[test]
fn arriving_beside_an_enemy_identifies_both_for_3_minutes() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", THERE.0, THERE.1)], MANUAL);
    edit(&mut b, fog);
    b.step();
    assert_eq!((b.s.seen[0][1], b.s.seen[1][0]), (0, 0));
    assert_eq!(b.apply(Attacker, "u1", &Command::Move { to: hex(HERE.0, HERE.1) }), Ok(None));
    for _ in 0..200 {
        tick(&mut b);
    }
    let (u1, u2) = (&b.s.units[0], &b.s.units[1]);
    assert_eq!(u1.idx, Some(hex(HERE.0, HERE.1)));
    assert_eq!((b.s.seen[0][1], b.s.seen[1][0]), (2, 2));
    assert_eq!((u1.id_until, u2.id_until), (b.s.t + 3 * 4, b.s.t + 3 * 4));
    let entry = |side: usize, e: UnitIx| b.s.mem[side].get(&e).map(|c| (c.idx, c.ident.is_some()));
    assert_eq!(entry(0, 1), Some((hex(THERE.0, THERE.1), true)));
    assert_eq!(entry(1, 0), Some((hex(HERE.0, HERE.1), true)));
}

/// The rules have nothing for an unseen enemy in the way, because a side observes every enemy next to its units. Battalions
/// crowd a small area in fog, where units see one hex. A copy walks the ticks of every minute.
#[test]
fn an_enemy_in_the_way_is_always_observed() {
    let mut rng = Rng::from_seed(2);
    let spot = |rng: &mut Rng| (20 + rng.below(9) as i32, 8 + rng.below(9) as i32);
    let unit = |i: usize| {
        let (q, r) = spot(&mut rng);
        (SIDES[i % 2], "reg", q, r)
    };
    let units: Vec<Put> = (0..28).map(unit).collect();
    let mut b = place(&units, MANUAL, 2);
    edit(&mut b, fog);
    let mut blocked = 0;
    while b.minute() < 240 {
        for (i, (side, ..)) in units.iter().enumerate() {
            if rng.below(12) == 0 {
                let (q, r) = spot(&mut rng);
                b.apply(*side, &format!("u{}", i + 1), &Command::Move { to: hex(q, r) }).unwrap();
            }
        }
        let mut s = b.s.clone();
        neighbours_are_observed(&b, &s);
        for _ in 0..TICKS_PER_MIN {
            let before = s.clone();
            move_units(&b.env, &mut s, &mut Out::default());
            s.t += 1;
            neighbours_are_observed(&b, &s);
            for (_, x) in alive(&s).filter(|(u, x)| before.units[*u as usize].idx != x.idx) {
                assert!(own(&s, x.side.foe()).all(|(_, foe)| foe.idx != x.idx), "tick {}: {} enters the hex of an enemy", s.t, x.id);
            }
            blocked += alive(&s).filter(|(u, x)| stopped_by_an_enemy(&s, &before.units[*u as usize], x)).count();
        }
        b.step();
    }
    assert!(blocked > 10, "{blocked}");
}

fn neighbours_are_observed(b: &Battle, s: &State) {
    for (_, x) in alive(s) {
        for (e, foe) in own(s, x.side.foe()).filter(|(_, foe)| dist(&b.env.map, at(x), at(foe)) <= 1) {
            assert_ne!(s.seen[x.side as usize][e as usize], 0, "tick {}: {} beside {}", s.t, foe.id, x.id);
        }
    }
}

/// Did an enemy in the next hex end the march of the unit in this tick, before a step or at its end?
fn stopped_by_an_enemy(s: &State, was: &Unit, now: &Unit) -> bool {
    let stopped = now.idx == was.idx && now.next.is_none() && now.path.is_empty();
    let to = was.next.or(was.path.first().copied());
    stopped && to.is_some_and(|to| own(s, now.side.foe()).any(|(_, foe)| foe.idx == Some(to)))
}

/// A number of ticks beyond 32 bits is a bug and panics; it never becomes another number (ADR 0001, decision 1).
#[test]
#[should_panic(expected = "step ticks exceed i32")]
fn a_step_of_too_many_ticks_panics() {
    let b = blocked(march());
    let cost = hex_minutes(&b.env, &b.s, &b.s.units[0], hex(HERE.0, HERE.1), hex(THERE.0, THERE.1));
    cost.unwrap().ticks(1 << 40);
}
