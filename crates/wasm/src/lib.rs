//! The WASM boundary of the rules core. Plain functions and types in the modules build the values, so native tests see them
//! too; the exported ones only call them. Values cross as JSON with integers, state as bytes, hashes as hexadecimal text.
//! An argument that is not taken throws its name (`names::Fail`).

pub mod data;
pub mod live;
pub mod names;
pub mod replay;

use names::Fail;
use rules_core::data::SHIPPED;
use rules_core::save::{RULE_VERSION, STATE_FORMAT};
use serde_json::json;
use wasm_bindgen::prelude::wasm_bindgen;

pub fn versions_json() -> String {
    json!({ "rule": RULE_VERSION, "data": rules_replay::data_version(SHIPPED), "stateFormat": STATE_FORMAT }).to_string()
}

#[wasm_bindgen]
pub fn versions() -> String {
    versions_json()
}

#[wasm_bindgen(js_name = coreHashes)]
pub fn core_hashes() -> String {
    rules_core::probe::core_hashes(SHIPPED)
}

/// The end hash of the replay in `bytes` (`replay::replay_bytes`), or `error: ...`.
#[wasm_bindgen(js_name = replayHash)]
pub fn replay_hash(bytes: &[u8]) -> String {
    rules_core::replay::replay_end_hash_from_bytes(SHIPPED, bytes).unwrap_or_else(|e| format!("error: {e:?}"))
}

#[wasm_bindgen(js_name = dataJson)]
pub fn data_json() -> Result<String, Fail> {
    data::data_json()
}

#[wasm_bindgen]
pub fn credits(nation: &str, side: &str, base: i32) -> Result<i32, Fail> {
    data::credits(nation, side, base)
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

#[wasm_bindgen]
pub struct Live(live::Live);

#[wasm_bindgen]
impl Live {
    #[wasm_bindgen(constructor)]
    pub fn new(setup: &str) -> Result<Live, Fail> {
        live::Live::new(setup).map(Live)
    }
    pub fn minute(&self) -> i32 {
        self.0.minute()
    }
    pub fn step(&mut self) {
        self.0.step();
    }
    pub fn ended(&self) -> String {
        self.0.ended().into()
    }
    pub fn check(&self, side: &str, unit: &str, order: &str) -> Result<String, Fail> {
        self.0.check(side, unit, order).map(Into::into)
    }
    pub fn apply(&mut self, side: &str, unit: &str, order: &str) -> Result<String, Fail> {
        self.0.apply(side, unit, order).map(Into::into)
    }
    #[wasm_bindgen(js_name = setCommander)]
    pub fn set_commander(&mut self, side: &str, mode: &str) -> Result<(), Fail> {
        self.0.set_commander(side, mode)
    }
    #[wasm_bindgen(js_name = setManual)]
    pub fn set_manual(&mut self, unit: &str, on: bool) -> Result<(), Fail> {
        self.0.set_manual(unit, on)
    }
    pub fn refresh(&mut self, side: &str, links: &str) -> Result<String, Fail> {
        self.0.refresh(side, links)
    }
    pub fn view(&self, side: &str, links: &str) -> Result<String, Fail> {
        self.0.view(side, links)
    }
    #[wasm_bindgen(js_name = takeEvents)]
    pub fn take_events(&mut self, side: &str) -> Result<String, Fail> {
        self.0.take_events(side)
    }
    #[wasm_bindgen(js_name = takeAiOrders)]
    pub fn take_ai_orders(&mut self) -> String {
        self.0.take_ai_orders()
    }
    pub fn resolve(&self, side: &str, contact: &str) -> Result<String, Fail> {
        self.0.resolve(side, contact)
    }
    pub fn all(&self) -> Result<String, Fail> {
        self.0.all()
    }
    pub fn inputs(&self) -> String {
        self.0.inputs()
    }
    pub fn hash(&self) -> String {
        self.0.hash()
    }
}

#[wasm_bindgen]
pub struct Replay(replay::Replay);

#[wasm_bindgen]
impl Replay {
    pub fn open(json: &str) -> Result<Replay, Fail> {
        replay::Replay::open(json).map(Replay)
    }
    pub fn duration(&self) -> i32 {
        self.0.duration()
    }
    pub fn hash(&mut self) -> Result<String, Fail> {
        self.0.hash()
    }
    pub fn frame(&mut self, at: i32, view: &str) -> Result<String, Fail> {
        self.0.frame(at, view)
    }
}
