//! Rules core shared by the server (native) and the browser (WASM).
//! Integer and fixed-point arithmetic only: no floating point, so every target
//! produces the same bytes. The contract is docs/adr/0001-determinism-contract.md.

mod ai;
pub mod battle;
pub mod canon;
pub mod coef;
pub mod combat;
pub mod data;
mod data_demo;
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
pub mod state;
mod support;
pub mod types;
pub mod units;
pub mod vision;
pub mod weather;

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = coreHashes)]
pub fn core_hashes_wasm() -> String {
    probe::core_hashes()
}

#[cfg(test)]
mod tests;
