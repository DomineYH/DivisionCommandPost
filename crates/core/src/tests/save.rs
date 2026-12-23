//! What `restore` refuses. A copy with one thing wrong is an error, not a panic and not a battle.

use super::kit::*;
use crate::battle::{Battle, Setup, SideSetup, UnitSetup};
use crate::canon::Canon;
use crate::coef::{COOL_MIN, DUR_MIN};
use crate::data::FIXED;
use crate::decode::{DecodeError, decode};
use crate::fx::Fx;
use crate::replay::{Command, Input, TimedInput};
use crate::save::{RestoreError, read, write};
use crate::state::*;
use crate::types::Side::{Attacker, Defender};
use crate::types::{MapId, NationId, UnitKind};
use std::collections::BTreeMap;

/// Magic, format, length and text of the rule version, data hash.
const FORMAT_AT: usize = 4;
const RULES_AT: usize = FORMAT_AT + 2 + 4;
const DATA_AT: usize = RULES_AT + 6;
const MAP_AT: usize = DATA_AT + 32;
const STATE_AT: usize = MAP_AT + 1;

fn restore(bytes: &[u8]) -> Result<Battle, RestoreError> {
    Battle::restore(&FIXED, MapId::Baek, bytes)
}

/// Contacts at both levels under numbers, a ghost, a step, an attack, a mission with losses and a patrol.
pub(super) fn battle() -> Battle {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 11), (Defender, "reg", 24, 10), (Attacker, "m2", 22, 16)], MANUAL);
    b.step();
    let attack = Command::Attack { target: "u2".into(), toward: hex(24, 11) };
    assert_eq!(b.apply(Attacker, "u5", &Command::Move { to: hex(6, 2) }), Ok(None));
    assert_eq!(b.apply(Attacker, "u1", &attack), Ok(None));
    assert_eq!(b.apply(Attacker, "u1", &Command::Patrol { to: hex(24, 12) }), Ok(None));
    b.step();
    edit(&mut b, |s| {
        let hit = BTreeMap::from([(1, Fx::from_int(3)), (2, Fx::ONE)]);
        let mission = Mission { idx: hex(24, 11), delay: 0, left: 4, started: true, fpf: false, men: Fx::from_int(4), obs: true, hit };
        s.units[3].mission = Some(mission);
        s.ghosts[0].push(Ghost { idx: hex(30, 20), t: 4 });
        s.sight[0].ghosts.push(Ghost { idx: hex(30, 20), t: 4 });
        s.sight[0].issued = 3;
    });
    b
}

/// What restoring says of a copy with a changed state.
fn refusal(f: impl FnOnce(&mut State)) -> Option<RestoreError> {
    let mut b = battle();
    f(&mut b.s);
    restore(&b.save()).err()
}

#[test]
fn a_battle_comes_back_as_it_was() {
    let b = battle();
    assert!(b.s.units[4].step_el > 0 && b.s.units[0].patrol.is_some() && b.s.units[0].order.is_some());
    assert_eq!(b.s.seen[0][..3], [0, 2, 1]);
    assert_eq!(b.s.sight[0].contacts.iter().map(|c| (c.unit, c.no)).collect::<Vec<_>>(), [(2, 1), (1, 2)]);
    let back = restore(&b.save()).unwrap();
    assert_eq!(back.s, b.s);
    assert_eq!(back.save(), b.save());
}

/// A save of format 1 is refused for its format, then for its rules, then for its data, which had no doctrine, and with the
/// head of today because it ends before the sight of the sides. It is never taken for a battle in which nothing has been
/// shown.
#[test]
fn a_save_of_format_1_is_refused() {
    let mut bytes = hex_file(include_str!("../../tests/fixtures/save-v1.hex"));
    assert_eq!((bytes[FORMAT_AT], &bytes[RULES_AT..DATA_AT]), (1, &b"core-1"[..]));
    assert_eq!(restore(&bytes).err(), Some(RestoreError::Format));
    bytes[FORMAT_AT] = 2;
    assert_eq!(restore(&bytes).err(), Some(RestoreError::Rules));
    bytes[DATA_AT - 1] = b'3';
    assert_eq!(restore(&bytes).err(), Some(RestoreError::Data));
    bytes[DATA_AT..MAP_AT].copy_from_slice(&battle().env.data_hash);
    assert_eq!(restore(&bytes).err(), Some(RestoreError::Decode(DecodeError::Short)));
    let mut sight = Vec::new();
    [Sight::default(), Sight::default()].put(&mut sight);
    assert_eq!(restore(&[bytes, sight].concat()).err(), Some(RestoreError::Invalid("sight.contacts")));
}

#[test]
fn another_head_is_refused() {
    let bytes = battle().save();
    let with = |at: usize, x: u8| {
        let mut copy = bytes.clone();
        assert_ne!(copy[at], x);
        copy[at] = x;
        restore(&copy).err()
    };
    assert_eq!(with(0, b'X'), Some(RestoreError::Magic));
    assert_eq!(with(FORMAT_AT, 1), Some(RestoreError::Format));
    assert_eq!(&bytes[RULES_AT..DATA_AT], b"core-3");
    assert_eq!(with(DATA_AT - 1, b'1'), Some(RestoreError::Rules));
    assert_eq!(with(DATA_AT, bytes[DATA_AT] ^ 1), Some(RestoreError::Data));
    assert_eq!(with(MAP_AT, 99), Some(RestoreError::Decode(DecodeError::Number)));
    // Dabudong has as many hexes and objectives as White Horse Hill: only the head tells them apart.
    assert_eq!(bytes[MAP_AT], MapId::Baek as u8);
    assert_eq!(with(MAP_AT, MapId::Dabu as u8), Some(RestoreError::Map));
    assert_eq!(Battle::restore(&FIXED, MapId::Dabu, &bytes).err(), Some(RestoreError::Map));
}

#[test]
fn damaged_bytes_are_refused() {
    let b = battle();
    let bytes = b.save();
    for n in 0..bytes.len() {
        assert_eq!(read(&b.env, &bytes[..n]).err(), Some(RestoreError::Decode(DecodeError::Short)), "cut to {n}");
    }
    assert_eq!(restore(&[&bytes[..], &[0]].concat()).err(), Some(RestoreError::Decode(DecodeError::Trailing)));
    // The number of units claims more than the bytes that are left.
    let units_at = STATE_AT + 4 + 4 + 4 + 1;
    let mut copy = bytes.clone();
    assert_eq!(copy[units_at..units_at + 4], 6u32.to_le_bytes());
    copy[units_at..units_at + 4].fill(0xFF);
    assert_eq!(restore(&copy).err(), Some(RestoreError::Decode(DecodeError::Short)));
}

/// One changed byte is refused or gives another state, hence another hash. It never panics.
#[test]
fn every_changed_byte_is_noticed() {
    let b = battle();
    let bytes = b.save();
    let (mut refused, mut other) = (0, 0);
    for at in 0..bytes.len() {
        let mut copy = bytes.clone();
        copy[at] ^= 0x81;
        match read(&b.env, &copy) {
            Err(_) => refused += 1,
            Ok(s) => {
                assert_ne!(write(&b.env, &s), bytes, "byte {at}");
                other += 1;
            }
        }
    }
    assert!(refused > 0 && other > 0);
}

#[test]
fn states_no_battle_can_hold_are_refused() {
    let invalid = |what| Some(RestoreError::Invalid(what));
    let off = 44 * 30;
    assert_eq!(refusal(|_| {}), None);
    assert_eq!(refusal(|s| s.units[0].org = Fx::from_raw(i64::MAX)), invalid("unit.org"));
    assert_eq!(refusal(|s| s.units[0].str = Fx::from_raw(-1)), invalid("unit.str"));
    assert_eq!(refusal(|s| s.units[0].ent = 541), invalid("unit.ent"));
    assert_eq!(refusal(|s| s.units[0].ammo = Fx::from_int(1000)), invalid("unit.ammo"));
    assert_eq!(refusal(|s| s.units[0].lost = Fx::from_raw(i64::MAX)), invalid("unit.lost"));
    assert_eq!(refusal(|s| s.units[0].item = 200), invalid("unit.item"));
    assert_eq!(refusal(|s| s.units[0].id = "u2".into()), invalid("unit.id"));
    assert_eq!(refusal(|s| s.units[0].idx = Some(off)), invalid("unit.idx"));
    assert_eq!(refusal(|s| s.units[0].idx = None), invalid("unit.alive"));
    assert_eq!(refusal(|s| s.units[0].path = vec![off]), invalid("unit.path"));
    assert_eq!(refusal(|s| s.units[0].post = Some(off)), invalid("unit.post"));
    assert_eq!(refusal(|s| s.units[0].hit_at = s.t + 1), invalid("unit times"));
    assert_eq!(refusal(|s| s.units[0].wait = -1), invalid("unit.wait"));
    // A battery that has fired waits for at most `COOL_MIN` minutes.
    let cool = |x| refusal(|s| s.units[3].cool = x);
    assert_eq!([cool(0), cool(COOL_MIN)], [None; 2]);
    assert_eq!([cool(i32::MIN), cool(-1), cool(COOL_MIN + 1)], [invalid("unit.cool"); 3]);
    // A step: the hex, and ticks that lie between its start and its end.
    assert_eq!(refusal(|s| s.units[2].step_el = 1), invalid("unit.next"));
    assert_eq!(refusal(|s| s.units[4].next = Some(off)), invalid("unit.next"));
    assert_eq!(refusal(|s| s.units[4].step_el = s.units[4].step_ticks), invalid("unit.next"));
    // Targets are enemies that exist.
    let attack = |tid, toward| Some(Order::Attack { tid, since: 0, on: false, toward, ai: false });
    assert_eq!(refusal(|s| s.units[0].order = attack(3, 0)), invalid("unit.order"));
    assert_eq!(refusal(|s| s.units[0].order = attack(6, 0)), invalid("unit.order"));
    assert_eq!(refusal(|s| s.units[0].order = attack(1, off)), invalid("unit.order"));
    assert_eq!(refusal(|s| s.units[0].order = Some(Order::Move { dest: off })), invalid("unit.order"));
    assert_eq!(refusal(|s| s.units[0].patrol.as_mut().unwrap().idx = off), invalid("unit.patrol"));
    // An attack was ordered and a patrol sent at a tick of this battle, the present one included.
    let ordered = |since| refusal(|s| s.units[0].order = Some(Order::Attack { tid: 1, since, on: false, toward: 0, ai: false }));
    let sent = |t0| refusal(|s| s.units[0].patrol.as_mut().unwrap().t0 = t0);
    let now = battle().s.t;
    assert_eq!([ordered(0), ordered(now), sent(0), sent(now)], [None; 4]);
    assert_eq!([ordered(-1), ordered(now + 1)], [invalid("unit.order"); 2]);
    assert_eq!([sent(-1), sent(now + 1)], [invalid("unit.patrol"); 2]);
    let mission = |f: fn(&mut Mission)| refusal(|s| f(s.units[3].mission.as_mut().unwrap()));
    assert_eq!(mission(|m| m.idx = 44 * 30), invalid("unit.mission"));
    assert_eq!(mission(|m| m.left = 0), invalid("unit.mission"));
    assert_eq!(mission(|m| _ = m.hit.insert(0, Fx::ONE)), invalid("unit.mission"));
    // The ledger.
    let contact = || Mem { idx: 0, t: 4, ident: None };
    assert_eq!(refusal(|s| s.mem[0].set(3, contact())), invalid("mem"));
    assert_eq!(refusal(|s| s.mem[0].set(6, contact())), invalid("mem"));
    assert_eq!(refusal(|s| s.mem[0].set(2, Mem { idx: off, ..contact() })), invalid("mem"));
    let ident = Some(Ident { br: UnitKind::Art, ap: 100, en: false, mv: false });
    assert_eq!(refusal(|s| s.mem[0].set(1, Mem { ident, ..contact() })), invalid("mem.ident"));
    assert_eq!(refusal(|s| s.seen[0][1] = 3), invalid("seen"));
    assert_eq!(refusal(|s| s.seen[0][1] = 1), invalid("seen"));
    assert_eq!(refusal(|s| s.seen[0][1] = 0), invalid("seen"));
    assert_eq!(refusal(|s| s.seen[0].truncate(5)), invalid("seen"));
    assert_eq!(refusal(|s| s.ghosts[0][0].idx = off), invalid("ghosts"));
    // What the side has been shown: the living contacts of the ledger, each under a number given out to it alone.
    let shown = |f: fn(&mut Sight)| refusal(|s| f(&mut s.sight[0]));
    assert_eq!(shown(|x| x.contacts[0].unit = 3), invalid("sight.contacts"));
    assert_eq!(shown(|x| x.contacts[0].unit = 6), invalid("sight.contacts"));
    assert_eq!(shown(|x| x.contacts[0].idx += 1), invalid("sight.contacts"));
    assert_eq!(shown(|x| x.contacts[1].ident = None), invalid("sight.contacts"));
    assert_eq!(shown(|x| x.contacts[1] = Contact { no: 3, ..x.contacts[0].clone() }), invalid("sight.contacts"));
    assert_eq!(shown(|x| _ = x.contacts.pop()), invalid("sight.contacts"));
    assert_eq!(shown(|x| x.contacts.swap(0, 1)), invalid("sight.contacts"));
    assert_eq!(refusal(|s| s.units[1].alive = false), invalid("sight.contacts"));
    assert_eq!(shown(|x| x.contacts[0].no = 0), invalid("sight.no"));
    assert_eq!(shown(|x| x.contacts[0].no = 4), invalid("sight.no"));
    assert_eq!(shown(|x| x.contacts[0].no = x.contacts[1].no), invalid("sight.no"));
    // Three enemy units in the minutes 0, 1 and 2.
    assert_eq!(shown(|x| x.issued = 9), None);
    assert_eq!(shown(|x| x.issued = 10), invalid("sight.issued"));
    assert_eq!(shown(|x| x.issued = u32::MAX), invalid("sight.issued"));
    assert_eq!(shown(|x| x.ghosts[0].idx = 44 * 30), invalid("sight.ghosts"));
    assert_eq!(shown(|x| x.ghosts[0].t = 12), invalid("sight.ghosts"));
    assert_eq!(shown(|x| x.ghosts[0].t = -4), invalid("sight.ghosts"));
    assert_eq!(shown(|x| x.ghosts[0].t = 1), invalid("sight.ghosts"));
    assert_eq!(shown(|x| x.seen_loss = Fx::from_raw(1)), invalid("sight.seen_loss"));
    assert_eq!(shown(|x| x.seen_loss = Fx::from_raw(-1)), invalid("sight.seen_loss"));
    // The battle.
    assert_eq!(refusal(|s| s.minute = 3), invalid("t"));
    assert_eq!(refusal(|s| s.minute = -1), invalid("minute"));
    assert_eq!(refusal(|s| s.minute = DUR_MIN + 1), invalid("minute"));
    assert_eq!(refusal(|s| s.night = !s.night), invalid("wx, hour, night"));
    assert_eq!(refusal(|s| s.hour += 1), invalid("wx, hour, night"));
    assert_eq!(refusal(|s| s.wx.temp += 1), invalid("wx, hour, night"));
    assert_eq!(refusal(|s| s.weather.clear()), invalid("weather"));
    assert_eq!(refusal(|s| _ = s.obj_owner.pop()), invalid("obj_owner"));
    assert_eq!(refusal(|s| _ = s.vis[1].pop()), invalid("vis"));
    assert_eq!(refusal(|s| s.ai_tgt[0][0] = Some(off)), invalid("ai_tgt"));
    assert_eq!(refusal(|s| s.sides[0].lost = Fx::from_raw(-1)), invalid("sides.lost"));
    assert_eq!(refusal(|s| s.sides[0].kills = 7), invalid("sides.kills"));
}

/// Both ends of a range that the rules can write are kept, and what lies beyond them is refused.
fn range(what: &'static str, least: i32, most: i32, set: fn(&mut State, i32)) {
    let with = |x| refusal(|s| set(s, x));
    assert_eq!([with(least), with(most)], [None; 2], "{what}");
    let refused = Some(RestoreError::Invalid(what));
    assert_eq!([with(i32::MIN), with(least - 1), with(most + 1), with(i32::MAX)], [refused; 4], "{what}");
}

/// `u4` is a battery that takes 10 minutes to emplace and half of that, 20 ticks, to limber up. Infantry has no guns.
#[test]
fn a_delay_is_at_most_the_time_to_limber_up() {
    range("unit.delay", 0, 20, |s, x| s.units[3].delay = x);
    range("unit.delay", 0, 0, |s, x| s.units[0].delay = x);
}

/// The minute in which emplacing begins counts, so 9 of the 10 are left after it.
#[test]
fn emplacing_takes_no_longer_than_the_guns_need() {
    range("unit.setup_left", 0, 9, |s, x| s.units[3].setup_left = x);
    range("unit.setup_left", 0, 0, |s, x| s.units[0].setup_left = x);
}

/// `u5` marches over open ground, 500 m at 2.4 km/h: 50 ticks. In a storm (0.75) at night (0.67) and in contact (2) it
/// would be 199.005.
#[test]
fn a_step_takes_no_longer_than_in_a_storm_at_night_in_contact() {
    let u5 = &battle().s.units[4];
    assert_eq!(u5.step_ticks, 50);
    let step = |x| refusal(|s| s.units[4].step_ticks = x);
    assert_eq!([step(u5.step_el + 1), step(200)], [None; 2]);
    assert_eq!([step(201), step(i32::MAX)], [Some(RestoreError::Invalid("unit.step_ticks")); 2]);
    assert_eq!([step(i32::MIN), step(u5.step_el)], [Some(RestoreError::Invalid("unit.next")); 2]);
}

/// The present tick is 8, and -4 stands for never. An ambush or a patrol identifies for 30 minutes.
#[test]
fn a_unit_stays_identified_for_30_minutes_at_most() {
    range("unit.id_until", -4, 8 + 120, |s, x| s.units[0].id_until = x);
}

#[test]
fn fire_reveals_a_unit_for_15_minutes_at_most() {
    range("unit.reveal_until", -4, 8 + 60, |s, x| s.units[0].reveal_until = x);
}

#[test]
fn a_mission_waits_for_6_minutes_at_most() {
    range("unit.mission.delay", 0, 6, |s, x| s.units[3].mission.as_mut().unwrap().delay = x);
}

/// A patrol of infantry goes up to 4 hexes, 10 minutes each, and is not back before the next minute.
#[test]
fn a_patrol_is_back_within_the_time_for_its_range() {
    range("unit.patrol.eta", 8 + 4, 8 + 160, |s, x| s.units[0].patrol.as_mut().unwrap().eta = x);
    // No battery sends one.
    let patrol = Patrol { idx: hex(22, 15), from: hex(22, 16), t0: 8, eta: 8 + 40 };
    assert_eq!(refusal(|s| s.units[3].patrol = Some(patrol)), Some(RestoreError::Invalid("unit.patrol.eta")));
}

/// The climate is 5 to 19 degrees: one more or less by chance, and 3 less in rain.
#[test]
fn the_forecast_stays_within_the_climate() {
    range("weather.temp", 5 - 1 - 3, 19 + 1, |s, x| s.weather[12].temp = x);
}

/// These look wrong but happen in battles of the TypeScript engine.
#[test]
fn odd_states_of_real_battles_are_kept() {
    // The contact has moved on since it was entered.
    assert_eq!(refusal(|s| put(s, 2, 30, 20)), None);
    // Routed while observed, when it is no contact any more, and with a step under way.
    let routed = |s: &mut State| {
        s.units[1].alive = false;
        s.sight[0].contacts.retain(|c| c.unit != 1);
    };
    assert_eq!(refusal(routed), None);
    assert_eq!(refusal(|s| s.units[4].alive = false), None);
    // Numbers are used up by contacts that are gone.
    let alone = |s: &mut State| {
        s.mem[0] = OrdMap::default();
        s.seen[0].fill(0);
        s.sight[0].contacts.clear();
    };
    assert_eq!(refusal(alone), None);
}

#[test]
fn repeated_and_reversed_keys_are_refused() {
    let b = battle();
    let bytes = b.save();
    let keys = |find: Vec<u8>, swap: Vec<u8>| {
        assert_eq!(find.len(), swap.len());
        let at: Vec<usize> = (0..bytes.len()).filter(|&i| bytes[i..].starts_with(&find)).collect();
        assert_eq!(at.len(), 1);
        restore(&[&bytes[..at[0]], &swap, &bytes[at[0] + find.len()..]].concat()).err()
    };
    let bytes_of = |x: &dyn Fn(&mut Vec<u8>)| {
        let mut out = Vec::new();
        x(&mut out);
        out
    };
    // `hit` in descending order.
    let hit = |first: u16, second: u16| {
        bytes_of(&|out| {
            2u32.put(out);
            (first, Fx::from_int(3)).put(out);
            (second, Fx::ONE).put(out);
        })
    };
    assert_eq!(keys(hit(1, 2), hit(2, 1)), Some(RestoreError::Decode(DecodeError::Keys)));
    assert_eq!(keys(hit(1, 2), hit(1, 1)), Some(RestoreError::Decode(DecodeError::Keys)));
    // `mem` with the same contact twice.
    let mem = |second: u16| {
        bytes_of(&|out| {
            2u32.put(out);
            let entries: Vec<_> = b.s.mem[0].iter().map(|(_, c)| c).collect();
            1u16.put(out);
            entries[0].put(out);
            second.put(out);
            entries[1].put(out);
        })
    };
    assert_eq!(keys(mem(2), mem(1)), Some(RestoreError::Decode(DecodeError::Keys)));
}

/// The bytes of what is recorded and replayed, written out by hand from the tables of ADR 0001.
#[test]
fn inputs_and_setups_have_fixed_bytes() {
    fn same<T: Canon + crate::decode::Decode + PartialEq + std::fmt::Debug>(x: T, want: &[u8]) {
        let mut out = Vec::new();
        x.put(&mut out);
        assert_eq!(out, want, "{x:?}");
        assert_eq!(decode(want), Ok(x));
    }
    same(Command::Move { to: 258 }, &[0, 2, 1]);
    same(Command::Attack { target: "u2".into(), toward: 5 }, &[1, 2, 0, 0, 0, b'u', b'2', 5, 0]);
    same(Command::Fire { to: 1 }, &[2, 1, 0]);
    same(Command::Patrol { to: 1 }, &[3, 1, 0]);
    same(Command::Stop, &[4]);
    let order = Input::Order { side: Defender, unit: "u".into(), cmd: Command::Stop };
    same(TimedInput { at: 37, input: order }, &[37, 0, 0, 0, 0, 1, 1, 0, 0, 0, b'u', 4]);
    same(Input::Aim { unit: "u".into(), toward: Some(7) }, &[1, 1, 0, 0, 0, b'u', 1, 7, 0]);
    same(Input::Aim { unit: "u".into(), toward: None }, &[1, 1, 0, 0, 0, b'u', 0]);
    same(Input::Commander { side: Attacker, mode: Commander::External }, &[2, 0, 2]);
    same(Input::Manual { unit: "u".into(), on: true }, &[3, 1, 0, 0, 0, b'u', 1]);
    assert_eq!(decode::<Command>(&[5]), Err(DecodeError::Number));
    assert_eq!(decode::<Input>(&[4]), Err(DecodeError::Number));
    let side = |nation, commander| SideSetup { nation, commander };
    let unit = UnitSetup { id: "a".into(), side: Defender, item: 3, name: "b".into(), grp: "".into(), idx: Some(2) };
    same(
        Setup { map: MapId::Baek, seed: 7, sides: [side(NationId::Rok, Commander::Manual), side(NationId::Kpa, Commander::Builtin)], units: vec![unit] },
        &[&[1, 7, 0, 0, 0, NationId::Rok as u8, 0, NationId::Kpa as u8, 1, 1, 0, 0, 0][..], &[1, 0, 0, 0, b'a', 1, 3, 1, 0, 0, 0, b'b', 0, 0, 0, 0, 1, 2, 0]].concat(),
    );
}
