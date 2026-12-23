//! Running into the enemy on the march, from `src/engine/move.ts:55-63` with `hurt` (`units.ts:19`) and `spotNow`
//! (`vision.ts:44`).

use super::kit::*;
use crate::battle::{Battle, Event};
use crate::fx::Fx;
use crate::movement::move_units;
use crate::path::hex_minutes;
use crate::rng::Rng;
use crate::state::*;
use crate::types::Side::{Attacker, Defender};

const HERE: (i32, i32) = (24, 12);
const THERE: (i32, i32) = (24, 11);

/// `u1` is about to enter the hex of `u2`, which came there since the last observation and is known to nobody.
pub(super) fn blocked(order: Order) -> Battle {
    let mut b = mini(&[(Attacker, "reg", HERE.0, HERE.1), (Defender, "reg", 24, 2)], MANUAL);
    b.step();
    edit(&mut b, |s| {
        put(s, 2, THERE.0, THERE.1);
        s.units[0].path = vec![hex(THERE.0, THERE.1), hex(24, 10)];
        s.units[0].order = Some(order);
    });
    assert_eq!((b.s.seen[0][1], b.s.seen[1][0]), (0, 0));
    b
}

pub(super) fn march() -> Order {
    Order::Move { dest: hex(24, 10) }
}

fn attack() -> Order {
    Order::Attack { tid: 1, since: 0, on: false, toward: hex(24, 10), ai: false }
}

fn tick(b: &mut Battle) -> Vec<Event> {
    move_units(&b.env, &mut b.s, &mut b.out);
    std::mem::take(&mut b.out).events
}

#[test]
fn a_hidden_enemy_in_the_way_is_an_ambush() {
    for order in [march(), attack()] {
        let mut b = blocked(order.clone());
        let mut rng = b.s.rng.clone();
        let loss = Fx::from_int(3) + rng.unit().mul_int(4);
        let t = b.s.t;
        assert_eq!(tick(&mut b), [Event::Ambush { unit: 0, target: 1, idx: hex(THERE.0, THERE.1) }]);

        // One random number: 3 to 7 percent of the men, and 18 of the organization.
        let (u1, u2) = (&b.s.units[0], &b.s.units[1]);
        assert_eq!(b.s.rng, rng);
        assert_eq!((u1.str, u1.org, u1.hit_at), (Fx::from_int(100) - loss, Fx::from_int(82), t));
        assert_eq!(u1.lost, loss.mul_int(b.item(0).men as i64).div_int(100));
        assert_eq!((b.s.sides[0].lost, b.s.sides[1].lost), (u1.lost, Fx::ZERO));
        assert_eq!((u2.str, u2.org), (Fx::from_int(100), Fx::from_int(100)));

        // Both identify the other: the ambusher for 30 minutes, the one that ran into it for 3.
        assert_eq!((b.s.seen[0][1], b.s.seen[1][0]), (2, 2));
        assert_eq!((u2.id_until, u1.id_until), (t + 30 * 4, t + 3 * 4));
        let entry = |side: usize, e: UnitIx| b.s.mem[side].get(&e).map(|c| (c.idx, c.ident.is_some()));
        assert_eq!(entry(0, 1), Some((hex(THERE.0, THERE.1), true)));
        assert_eq!(entry(1, 0), Some((hex(HERE.0, HERE.1), true)));

        // The march ends where it is; an attack stays ordered.
        assert_eq!((u1.idx, u1.next, u1.path.len()), (Some(hex(HERE.0, HERE.1)), None, 0));
        assert_eq!(u1.order, (order == attack()).then_some(order));
    }
}

#[test]
fn the_losses_of_an_ambush_spread_from_3_to_7_percent() {
    let mut b = blocked(march());
    let start = b.s.clone();
    let mut losses: Vec<Fx> = Vec::new();
    for seed in 1..=300 {
        b.s = State { rng: Rng::from_seed(seed), ..start.clone() };
        tick(&mut b);
        losses.push(Fx::from_int(100) - b.s.units[0].str);
    }
    let (least, most) = (*losses.iter().min().unwrap(), *losses.iter().max().unwrap());
    assert!((Fx::from_int(3)..Fx::ratio(31, 10)).contains(&least), "{least:?}");
    assert!((Fx::ratio(69, 10)..Fx::from_int(7)).contains(&most), "{most:?}");
}

/// An observed enemy in the way ends the march too, but nothing happens to anyone.
#[test]
fn an_observed_enemy_in_the_way_is_no_ambush() {
    let mut b = blocked(march());
    let c = Mem { idx: hex(THERE.0, THERE.1), t: b.s.t, ident: None };
    b.s.seen[0][1] = 1;
    b.s.mem[0].set(1, c);
    let mut want = b.s.clone();
    want.units[0].path.clear();
    want.units[0].order = None;
    assert_eq!(tick(&mut b), []);
    assert_eq!(b.s, want);
}

/// A number of ticks beyond 32 bits is a bug and panics; it never becomes another number (ADR 0001, decision 1).
#[test]
#[should_panic(expected = "step ticks exceed i32")]
fn a_step_of_too_many_ticks_panics() {
    let b = blocked(march());
    let cost = hex_minutes(&b.env, &b.s, &b.s.units[0], hex(HERE.0, HERE.1), hex(THERE.0, THERE.1));
    cost.unwrap().ticks(1 << 40);
}
