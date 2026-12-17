//! What a battle is fed from outside, in the form that replays record, and playing it again to the end.

use crate::battle::{Battle, Setup, SetupError};
use crate::canon::Canon;
use crate::coef::DUR_MIN;
use crate::data::DataSet;
use crate::decode::{Decode, DecodeError, Reader, state_enum, state_struct};
use crate::state::{Commander, Hex};
use crate::types::Side;

state_enum! {
    /// An order to one unit. Attacks name the target and the hex where the ordering side knows it to be.
    pub enum Command {
        Move { to: Hex } = 0,
        Attack { target: String, toward: Hex } = 1,
        Fire { to: Hex } = 2,
        Patrol { to: Hex } = 3,
        Stop = 4,
    }

    pub enum Input {
        Order { side: Side, unit: String, cmd: Command } = 0,
        Aim { unit: String, toward: Option<Hex> } = 1,
        Commander { side: Side, mode: Commander } = 2,
        Manual { unit: String, on: bool } = 3,
    }
}

state_struct! {
    /// An input given when the battle had run for `at` minutes. Inputs of one minute take effect in their order.
    pub struct TimedInput {
        pub at: i32,
        pub input: Input,
    }
}

impl Command {
    /// The hex the order names.
    pub fn hex(&self) -> Option<Hex> {
        match self {
            Command::Move { to } | Command::Fire { to } | Command::Patrol { to } | Command::Attack { toward: to, .. } => Some(*to),
            Command::Stop => None,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ReplayError {
    Decode(DecodeError),
    Setup(SetupError),
    /// No battle lasts this many minutes.
    Duration(i32),
    /// The input, by its place, comes before the one ahead of it or after the end.
    Time(usize),
    /// The input, by its place, names a hex that the map does not have.
    OffMap(usize),
    /// The battle ended in this minute, before the replay did.
    Ended(i32),
}

/// The state hash after `duration` minutes. The inputs of a minute meet the state that the battle has reached in that
/// minute, those of the last minute included.
pub fn replay_end_hash(
    data: &'static DataSet,
    setup: &Setup,
    inputs: &[TimedInput],
    duration: i32,
) -> Result<String, ReplayError> {
    if !(0..=DUR_MIN).contains(&duration) {
        return Err(ReplayError::Duration(duration));
    }
    let mut earliest = 0;
    for (i, x) in inputs.iter().enumerate() {
        if !(earliest..=duration).contains(&x.at) {
            return Err(ReplayError::Time(i));
        }
        earliest = x.at;
    }
    let mut b = Battle::new(data, setup).map_err(ReplayError::Setup)?;
    let mut rest = inputs.iter().enumerate().peekable();
    loop {
        while let Some((i, x)) = rest.next_if(|(_, x)| x.at == b.minute()) {
            b.feed(&x.input).map_err(|_| ReplayError::OffMap(i))?;
        }
        if b.minute() == duration {
            return Ok(b.hash());
        }
        if b.ended().is_some() {
            return Err(ReplayError::Ended(b.minute()));
        }
        b.step();
    }
}

/// The canonical bytes of a replay. They carry no rule or data version: they pass between builds of one version.
pub fn replay_bytes(setup: &Setup, inputs: &[TimedInput], duration: i32) -> Vec<u8> {
    let mut out = Vec::new();
    setup.put(&mut out);
    inputs.put(&mut out);
    duration.put(&mut out);
    out
}

pub fn replay_end_hash_from_bytes(data: &'static DataSet, bytes: &[u8]) -> Result<String, ReplayError> {
    let read = || {
        let mut r = Reader::new(bytes);
        let replay = (Setup::read(&mut r)?, Vec::<TimedInput>::read(&mut r)?, i32::read(&mut r)?);
        r.end()?;
        Ok(replay)
    };
    let (setup, inputs, duration) = read().map_err(ReplayError::Decode)?;
    replay_end_hash(data, &setup, &inputs, duration)
}
