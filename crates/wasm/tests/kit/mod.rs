//! Small battles through the boundary, as JSON in and JSON out.
#![allow(dead_code)]

use serde_json::{Value, json};

pub const COLS: i32 = 44;

pub fn json(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|e| panic!("{e}: {text}"))
}

/// JSON, or null for the empty string that stands for nothing.
pub fn maybe(text: &str) -> Value {
    if text.is_empty() { Value::Null } else { json(text) }
}

pub fn at(q: i32, r: i32) -> Value {
    json!({ "q": q, "r": r })
}

/// Every number in it is an integer of 32 bits.
pub fn assert_integers(v: &Value, path: &str) {
    match v {
        Value::Number(n) => assert!(n.as_i64().is_some_and(|n| i32::try_from(n).is_ok()), "{path}: {n}"),
        Value::Array(rows) => rows.iter().for_each(|x| assert_integers(x, &format!("{path}[]"))),
        Value::Object(fields) => fields.iter().for_each(|(k, x)| assert_integers(x, &format!("{path}.{k}"))),
        _ => {}
    }
}
