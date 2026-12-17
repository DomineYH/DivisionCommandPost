//! What a battle is fed from outside, in the form that replays record.

use crate::decode::{state_enum, state_struct};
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
