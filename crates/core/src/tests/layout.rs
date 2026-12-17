//! The saved bytes of format 2. The expected bytes are written out in `tests/fixtures/state-v2.hex`.

use super::kit::hex_file;
use crate::canon::Canon;
use crate::decode::{DecodeError, decode};
use crate::fx::Fx;
use crate::rng::Rng;
use crate::state::*;
use crate::types::{NationId, Side, UnitKind, Wx, WxKind};
use std::collections::BTreeMap;

fn put(x: &impl Canon) -> Vec<u8> {
    let mut out = Vec::new();
    x.put(&mut out);
    out
}

/// Every field differs from its starting value in the first unit; the second shows the absent ones.
fn state() -> State {
    let moving = Unit {
        id: "u1".into(),
        side: Side::Attacker,
        item: 3,
        name: "제1대대".into(),
        grp: "11연대".into(),
        idx: Some(556),
        str: Fx::ratio(573, 10),
        org: Fx::ratio(41, 2),
        ent: 270,
        ammo: Fx::ratio(19, 2),
        next: Some(557),
        step_el: 7,
        step_ticks: 54,
        step_min: Fx::ratio(27, 2),
        path: vec![558, 602],
        order: Some(Order::Attack { tid: 1, since: 100, on: true, toward: 603, ai: true }),
        delay: 20,
        emplaced: false,
        setup_left: 6,
        mission: Some(Mission {
            idx: 700,
            delay: 3,
            left: 5,
            started: true,
            fpf: true,
            men: Fx::ratio(25, 2),
            obs: true,
            hit: BTreeMap::from([(258, Fx::ratio(15, 2)), (1, Fx::from_int(5))]),
        }),
        cool: 2,
        patrol: Some(Patrol { idx: 640, from: 556, t0: 120, eta: 240 }),
        auto: true,
        manual: true,
        alive: true,
        wait: 4,
        post: Some(90),
        fired_at: 140,
        hit_at: 136,
        fight_at: 132,
        retreat_at: 128,
        id_until: 160,
        reveal_until: 200,
        fpf_at: -396,
        lost: Fx::ratio(683, 2),
    };
    let absent = Unit {
        id: "적".into(),
        side: Side::Defender,
        item: 0,
        name: "".into(),
        grp: "".into(),
        idx: None,
        str: Fx::from_int(100),
        org: Fx::ratio(1, 3),
        ent: 540,
        ammo: Fx::ZERO,
        next: None,
        step_el: 0,
        step_ticks: 0,
        step_min: Fx::ONE,
        path: vec![],
        order: Some(Order::Move { dest: 1319 }),
        delay: 0,
        emplaced: true,
        setup_left: 0,
        mission: None,
        cool: 0,
        patrol: None,
        auto: false,
        manual: false,
        alive: false,
        wait: 0,
        post: None,
        fired_at: -396,
        hit_at: -396,
        fight_at: -396,
        retreat_at: -396,
        id_until: -4,
        reveal_until: -4,
        fpf_at: -396,
        lost: Fx::ZERO,
    };
    // Inserted out of key order: the bytes keep the order of insertion.
    let mut mem = OrdMap::default();
    mem.set(9, Mem { idx: 12, t: 148, ident: None });
    mem.set(1, Mem { idx: 603, t: 144, ident: Some(Ident { br: UnitKind::Art, ap: 400, en: true, mv: true }) });
    let ident = Some(Ident { br: UnitKind::Arm, ap: 900, en: true, mv: false });
    let shown = Sight {
        contacts: vec![Contact { unit: 9, no: 7, idx: 12, ident: None }, Contact { unit: 1, no: 258, idx: 603, ident }],
        issued: 66051,
        ghosts: vec![Ghost { idx: 90, t: 144 }],
        seen_loss: Fx::ratio(9, 4),
    };
    State {
        t: 148,
        minute: 37,
        rng: Rng::from_state(0xEFBE_ADDE),
        phase: Phase::End,
        units: vec![moving, absent],
        obj_owner: vec![Side::Defender, Side::Attacker],
        weather: vec![Wx { k: WxKind::Snow, temp: -5, h: 6 }, Wx { k: WxKind::Fog, temp: 3, h: 9 }],
        wx: Wx { k: WxKind::Storm, temp: 21, h: 12 },
        hour: 18,
        night: true,
        sides: [
            SideState { nation: NationId::Rok, commander: Commander::External, lost: Fx::ratio(683, 2), kills: 3 },
            SideState { nation: NationId::Pva, commander: Commander::Builtin, lost: Fx::ratio(9, 4), kills: 1 },
        ],
        seen: [vec![0, 2], vec![1, 0]],
        mem: [mem, OrdMap::default()],
        ghosts: [vec![], vec![Ghost { idx: 77, t: 88 }]],
        vis: [vec![true, false, true], vec![true]],
        ai_tgt: [vec![Some(1319), None], vec![]],
        sight: [shown, Sight::default()],
    }
}

#[test]
fn state_bytes_of_format_2() {
    let want = hex_file(include_str!("../../tests/fixtures/state-v2.hex"));
    assert_eq!(put(&state()), want);
    assert_eq!(decode(&want), Ok(state()));
}

#[test]
fn format_2_only_adds_to_the_end_of_format_1() {
    let [old, new] = [include_str!("../../tests/fixtures/state-v1.hex"), include_str!("../../tests/fixtures/state-v2.hex")].map(hex_file);
    assert_eq!(new[..old.len()], old);
    assert_eq!(new[old.len()..], put(&state().sight));
}

#[test]
fn bytes_that_no_state_writes_are_refused() {
    let bytes = put(&state());
    for n in 0..bytes.len() {
        assert_eq!(decode::<State>(&bytes[..n]), Err(DecodeError::Short), "cut to {n}");
    }
    assert_eq!(decode::<State>(&[&bytes[..], &[0]].concat()), Err(DecodeError::Trailing));
    assert_eq!(decode::<bool>(&[2]), Err(DecodeError::Number));
    assert_eq!(decode::<Option<u8>>(&[2, 0]), Err(DecodeError::Number));
    assert_eq!(decode::<Phase>(&[99]), Err(DecodeError::Number));
    assert_eq!(decode::<Order>(&[2, 0, 0]), Err(DecodeError::Number));
    assert_eq!(decode::<String>(&[1, 0, 0, 0, 0xFF]), Err(DecodeError::Utf8));
    // A length is checked before anything is read or reserved for it.
    assert_eq!(decode::<Vec<State>>(&[0xFF, 0xFF, 0xFF, 0xFF, 0]), Err(DecodeError::Short));
    assert_eq!(decode::<String>(&[2, 0, 0, 0, b'a']), Err(DecodeError::Short));
    let repeated = [2, 0, 0, 0, 7, 1, 7, 2];
    assert_eq!(decode::<OrdMap<u8, u8>>(&repeated), Err(DecodeError::Keys));
    assert_eq!(decode::<BTreeMap<u8, u8>>(&repeated), Err(DecodeError::Keys));
    let reversed = [2, 0, 0, 0, 7, 1, 6, 2];
    assert!(decode::<OrdMap<u8, u8>>(&reversed).is_ok());
    assert_eq!(decode::<BTreeMap<u8, u8>>(&reversed), Err(DecodeError::Keys));
}
