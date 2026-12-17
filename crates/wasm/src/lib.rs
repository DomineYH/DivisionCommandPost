//! The WASM boundary of the rules core. Plain functions build the values, so native tests see them too; the exported
//! ones only call them. Values cross as JSON with integers, state as bytes, hashes as hexadecimal text.

use rules_core::data::DEMO;
use rules_core::save::{RULE_VERSION, STATE_FORMAT};
use rules_core::{probe, replay};
use serde_json::json;
use wasm_bindgen::prelude::wasm_bindgen;

pub fn versions_json() -> String {
    json!({ "rule": RULE_VERSION, "data": rules_replay::data_version(&DEMO), "stateFormat": STATE_FORMAT }).to_string()
}

#[wasm_bindgen]
pub fn versions() -> String {
    versions_json()
}

#[wasm_bindgen(js_name = coreHashes)]
pub fn core_hashes() -> String {
    probe::core_hashes()
}

/// The end hash of the replay in `bytes` (`replay::replay_bytes`), or `error: ...`.
#[wasm_bindgen(js_name = replayHash)]
pub fn replay_hash(bytes: &[u8]) -> String {
    replay::replay_end_hash_from_bytes(&DEMO, bytes).unwrap_or_else(|e| format!("error: {e:?}"))
}
