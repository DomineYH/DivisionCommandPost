//! The WASM boundary of the rules core. Plain functions and types in the modules build the values, so native tests see them
//! too; the exported ones only call them. Values cross as JSON with integers, state as bytes, hashes as hexadecimal text.
//! An argument that is not taken throws its name (`names::Fail`).

pub mod data;
pub mod names;

use names::Fail;
use rules_core::data::DEMO;
use rules_core::save::{RULE_VERSION, STATE_FORMAT};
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
    rules_core::probe::core_hashes()
}

/// The end hash of the replay in `bytes` (`replay::replay_bytes`), or `error: ...`.
#[wasm_bindgen(js_name = replayHash)]
pub fn replay_hash(bytes: &[u8]) -> String {
    rules_core::replay::replay_end_hash_from_bytes(&DEMO, bytes).unwrap_or_else(|e| format!("error: {e:?}"))
}

#[wasm_bindgen(js_name = dataJson)]
pub fn data_json() -> String {
    data::data_json()
}

#[wasm_bindgen(js_name = aiPick)]
pub fn ai_pick(nation: &str, credits: i32) -> Result<Vec<u8>, Fail> {
    data::ai_pick(nation, credits)
}

#[wasm_bindgen(js_name = buildRoster)]
pub fn build_roster(nation: &str, picks: &[u8]) -> Result<String, Fail> {
    data::build_roster_json(nation, picks)
}

#[wasm_bindgen(js_name = deployUnits)]
pub fn deploy_units(map: &str, side: &str, own: &str) -> Result<String, Fail> {
    data::deploy_units_json(map, side, own)
}

#[wasm_bindgen]
pub fn zone(map: &str, side: &str) -> Result<Vec<i32>, Fail> {
    data::zone(map, side)
}

#[wasm_bindgen(js_name = canPlace)]
pub fn can_place(map: &str, side: &str, nation: &str, item: i32, hex: i32, occ: &[u8]) -> Result<bool, Fail> {
    data::can_place(map, side, nation, item, hex, occ)
}

#[wasm_bindgen(js_name = autoDeploy)]
pub fn auto_deploy(map: &str, side: &str, nation: &str, items: &[u8]) -> Result<Vec<i32>, Fail> {
    data::auto_deploy(map, side, nation, items)
}

#[wasm_bindgen]
pub fn dist(map: &str, a: i32, b: i32) -> Result<i32, Fail> {
    data::dist(map, a, b)
}
