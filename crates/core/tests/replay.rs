//! Playing a recorded battle again: when each input takes effect, and which records are refused.

use rules_core::battle::{Battle, EndReason, Setup};
use rules_core::data::FIXED;
use rules_core::decode::DecodeError;
use rules_core::probe::Matchup;
use rules_core::replay::{Command, Input, ReplayError, TimedInput, replay_bytes, replay_end_hash, replay_end_hash_from_bytes};
use rules_core::state::Commander;
use rules_core::types::{MapId, NationId, Side};

/// `u11` is a battery that the side's AI commands.
fn setup() -> Setup {
    let nations = [NationId::Rok, NationId::Pva];
    Matchup { map: MapId::Baek, nations, seed: 7, commanders: [Commander::Builtin; 2] }.auto(&FIXED, 100)
}

/// The attacker alone: the battle ends in its first minute.
fn walkover() -> Setup {
    let mut setup = setup();
    setup.units.retain(|u| u.side == Side::Attacker);
    setup
}

fn manual(on: bool) -> Input {
    Input::Manual { unit: "u11".into(), on }
}

fn timed(inputs: &[(i32, Input)]) -> Vec<TimedInput> {
    inputs.iter().map(|(at, input)| TimedInput { at: *at, input: input.clone() }).collect()
}

fn end_hash(inputs: &[(i32, Input)], duration: i32) -> Result<String, ReplayError> {
    replay_end_hash(&FIXED, &setup(), &timed(inputs), duration)
}

/// The battle played by hand: `input` is given once, when `at` minutes have passed.
fn by_hand(at: i32, input: &Input, duration: i32) -> String {
    let mut b = Battle::new(&FIXED, &setup()).unwrap();
    (0..at).for_each(|_| b.step());
    b.feed(input).unwrap();
    (at..duration).for_each(|_| b.step());
    b.hash()
}

#[test]
fn inputs_of_one_minute_take_effect_in_their_order() {
    let on_last = end_hash(&[(5, manual(false)), (5, manual(true))], 30);
    let off_last = end_hash(&[(5, manual(true)), (5, manual(false))], 30);
    assert_eq!(on_last, Ok(by_hand(5, &manual(true), 30)));
    assert_eq!(off_last, Ok(by_hand(5, &manual(false), 30)));
    assert_ne!(on_last, off_last);
}

#[test]
fn inputs_of_the_first_and_the_last_minute_take_effect_once() {
    let order = Input::Order { side: Side::Attacker, unit: "u2".into(), cmd: Command::Move { to: 8 * 44 + 20 } };
    for at in [0, 30] {
        let with = end_hash(&[(at, order.clone())], 30);
        assert_eq!(with, Ok(by_hand(at, &order, 30)));
        assert_ne!(with, end_hash(&[], 30));
    }
    // With no minute to play, both are the same one.
    assert_eq!(end_hash(&[(0, order.clone())], 0), Ok(by_hand(0, &order, 0)));
}

#[test]
fn a_battle_that_ends_before_the_replay_is_an_error() {
    let mut b = Battle::new(&FIXED, &walkover()).unwrap();
    b.step();
    assert_eq!(b.ended(), Some(EndReason::Annihilation));
    assert_eq!(replay_end_hash(&FIXED, &walkover(), &[], 1), Ok(b.hash()));
    assert_eq!(replay_end_hash(&FIXED, &walkover(), &[], 2), Err(ReplayError::Ended(1)));
    assert_eq!(replay_end_hash(&FIXED, &walkover(), &timed(&[(2, manual(true))]), 2), Err(ReplayError::Ended(1)));
}

#[test]
fn times_outside_the_battle_or_out_of_order_are_errors() {
    let m = || manual(true);
    assert_eq!(end_hash(&[], -1), Err(ReplayError::Duration(-1)));
    assert_eq!(end_hash(&[], 2161), Err(ReplayError::Duration(2161)));
    assert_eq!(end_hash(&[(-1, m())], 10), Err(ReplayError::Time(0)));
    assert_eq!(end_hash(&[(3, m()), (2, m())], 10), Err(ReplayError::Time(1)));
    assert_eq!(end_hash(&[(3, m()), (11, m())], 10), Err(ReplayError::Time(1)));
}

#[test]
fn an_input_off_the_map_is_an_error() {
    let off = Input::Order { side: Side::Attacker, unit: "u2".into(), cmd: Command::Move { to: 1320 } };
    assert_eq!(end_hash(&[(1, manual(true)), (2, off)], 10), Err(ReplayError::OffMap(1)));
}

#[test]
fn a_replay_comes_back_from_its_bytes() {
    let inputs = timed(&[(0, manual(true)), (7, Input::Commander { side: Side::Defender, mode: Commander::Manual })]);
    let mut bytes = replay_bytes(&setup(), &inputs, 20);
    assert_eq!(replay_end_hash_from_bytes(&FIXED, &bytes), replay_end_hash(&FIXED, &setup(), &inputs, 20));
    bytes.push(0);
    assert_eq!(replay_end_hash_from_bytes(&FIXED, &bytes), Err(ReplayError::Decode(DecodeError::Trailing)));
    bytes.truncate(bytes.len() - 2);
    assert_eq!(replay_end_hash_from_bytes(&FIXED, &bytes), Err(ReplayError::Decode(DecodeError::Short)));
}
