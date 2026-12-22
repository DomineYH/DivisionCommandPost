//! A damaged save that restoring accepts must also be playable: no number in it may make the rules panic later.

use super::kit::{edit, steps};
use super::save::battle;
use crate::save::read;
use crate::state::Commander;
use crate::types::SIDES;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::thread;

const MINUTES: usize = 12;
const EXTREMES: [&[u8]; 6] = [
    &i32::MIN.to_le_bytes(),
    &i32::MAX.to_le_bytes(),
    &(-1i32).to_le_bytes(),
    &0i32.to_le_bytes(),
    &i64::MIN.to_le_bytes(),
    &i64::MAX.to_le_bytes(),
];

#[test]
fn a_damaged_save_that_is_restored_can_be_played() {
    let panics: Vec<String> = EXTREMES.map(|x| thread::spawn(|| sweep(x))).into_iter().flat_map(|t| t.join().unwrap()).collect();
    assert!(panics.is_empty(), "{panics:#?}");
}

/// Writes `x` over every byte position, one at a time, and plays the copies that are restored. Gives those that panicked.
/// `read` is what `Battle::restore` accepts by; the battle around it is reused because building its map takes most of the
/// time.
fn sweep(x: &[u8]) -> Vec<String> {
    let mut b = battle();
    let bytes = b.save();
    let (mut played, mut panics) = (0, Vec::new());
    for at in 0..=bytes.len() - x.len() {
        let mut copy = bytes.clone();
        copy[at..at + x.len()].copy_from_slice(x);
        if copy == bytes {
            continue;
        }
        let Ok(restored) = read(&b.env, &copy) else { continue };
        for mode in [Commander::Manual, Commander::Builtin] {
            edit(&mut b, |s| *s = restored.clone());
            let play = || {
                SIDES.into_iter().for_each(|side| b.set_commander(side, mode));
                steps(&mut b, MINUTES);
            };
            if catch_unwind(AssertUnwindSafe(play)).is_err() {
                panics.push(format!("byte {at} = {x:02x?}, {mode:?}"));
            }
            played += 1;
        }
    }
    assert!(played > 0, "{x:02x?}: no copy was restored");
    panics
}
