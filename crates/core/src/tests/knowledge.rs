//! What the ledger of contacts holds, from `src/engine/knowledge.test.ts`.

use super::kit::*;
use crate::battle::Battle;
use crate::fx::Fx;
use crate::state::*;
use crate::types::Side::{Attacker, Defender};
use crate::types::UnitKind;

#[test]
fn o2_ledger_entry_is_a_copy_of_the_moment_of_observation() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 11), (Defender, "reg", 24, 10)], MANUAL);
    edit(&mut b, |s| s.units[1].str = Fx::ratio(573, 10));
    b.step();
    assert_eq!(b.item(1).men, 650);
    // 650 men at 57.3 % are 372, and 400 in round hundreds.
    let ident = |ap, en| Some(Ident { br: UnitKind::Inf, ap, en, mv: false });
    let mut want = OrdMap::default();
    want.set(1, Mem { idx: hex(24, 11), t: 4, ident: ident(400, false) });
    want.set(2, Mem { idx: hex(24, 10), t: 4, ident: None });
    assert_eq!(b.s.mem[0], want);
    // The entry does not follow the unit until it is observed again.
    edit(&mut b, |s| {
        s.units[1].str = Fx::from_int(20);
        s.units[1].ent = 450;
    });
    assert_eq!(b.s.mem[0], want);
    b.step();
    assert_eq!(b.s.mem[0].get(&1), Some(&Mem { idx: hex(24, 11), t: 8, ident: ident(100, true) }));
}

/// What the attacker sees, and the hex its battery fires at.
type Minute = (Vec<u8>, Option<Hex>);

/// u1 and u2 identify u4 and u5 two hexes away. The battery u3 fires on its own at one of them.
fn auto_fire(ent: i32) -> (Battle, [Minute; 6]) {
    let units = [
        (Attacker, "reg", 24, 13),
        (Attacker, "reg", 27, 13),
        (Attacker, "m2", 24, 16),
        (Defender, "reg", 24, 11),
        (Defender, "reg", 27, 11),
    ];
    let mut b = mini(&units, [Commander::External, Commander::Manual]);
    edit(&mut b, |s| s.units[3].ent = ent);
    let log = [(); 6].map(|_| {
        b.step();
        (b.s.seen[0].clone(), b.s.units[2].mission.as_ref().map(|m| m.idx))
    });
    (b, log)
}

#[test]
fn o1_entrenchment_below_level_two_does_not_change_auto_fire() {
    let ((plain, plain_log), (dug, dug_log)) = (auto_fire(0), auto_fire(270));
    assert_eq!([&plain, &dug].map(|b| b.s.units[3].ent / 180), [0, 1]); // The battles do differ.
    for b in [&plain, &dug] {
        assert_eq!(b.s.seen[0][..5], [0, 0, 0, 2, 2]);
    }
    assert_eq!(dug_log, plain_log);
    assert_eq!(plain_log[5].1, Some(hex(24, 11))); // Equally worth it: the contact with the lower number.
}

#[test]
fn o1_hidden_morale_and_low_entrenchment_do_not_change_the_attack_decision() {
    // u9 decides in the first minute, before the fighting, whether to attack the identified u10 in the next hex.
    let world = |org, ent| {
        let far = [6, 9, 12, 15, 18, 21].map(|r| (Attacker, "reg", 2, r));
        let units = [&KEEP[..], &far, &[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 12)]].concat();
        let mut b = mini(&units, [Commander::Builtin, Commander::Manual]);
        edit(&mut b, |s| (s.units[9].org, s.units[9].ent) = (Fx::from_int(org), ent));
        b.step();
        let mut orders = b.take_ai_orders();
        orders.retain(|o| o.unit == 8);
        (b, orders)
    };
    let ((strong, strong_orders), (weak, weak_orders)) = (world(100, 270), world(30, 0));
    let (x, y) = (&strong.s.units[9], &weak.s.units[9]); // The battles do differ, also after a minute of recovery.
    assert!(x.org - y.org > Fx::from_int(60));
    assert_eq!([x.ent / 180, y.ent / 180], [1, 0]);
    assert_eq!(strong.s.seen[0][9], 2);
    assert_eq!(weak_orders, strong_orders);
    assert_eq!(weak.s.units[8].order, strong.s.units[8].order);
}
