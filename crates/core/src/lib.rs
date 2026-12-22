//! Rules core shared by the server (native) and the browser (WASM).
//! Integer and fixed-point arithmetic only: no floating point, so every target
//! produces the same bytes. The contract is docs/adr/0001-determinism-contract.md.

mod ai;
pub mod battle;
pub mod canon;
pub mod coef;
pub mod combat;
pub mod data;
mod data_catalog;
#[cfg(feature = "fixed")]
mod data_fixed;
pub mod decode;
pub mod deploy;
pub mod fx;
pub mod hex;
mod intake;
mod movement;
mod orders;
pub mod path;
pub mod probe;
pub mod replay;
pub mod rng;
pub mod save;
pub mod sight;
pub mod state;
mod support;
pub mod types;
pub mod units;
pub mod view;
pub mod vision;
pub mod weather;

pub use orders::patrol_range;

#[cfg(test)]
mod tests;
