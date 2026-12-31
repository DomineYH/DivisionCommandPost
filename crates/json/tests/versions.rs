use rules_core::data::SHIPPED;
use serde_json::{Value, json};

#[test]
fn versions_are_those_that_replays_and_saves_carry() {
    let got: Value = serde_json::from_str(&rules_replay::versions_json()).unwrap();
    assert_eq!(got, json!({ "rule": "core-4", "data": rules_replay::data_version(SHIPPED), "stateFormat": 2 }));
    assert_eq!(got["data"].as_str().unwrap().len(), 64);
}
