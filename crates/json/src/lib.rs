//! What the rules core gives out and takes in, as JSON with integers. The browser gets it through `crates/wasm`, the server
//! uses it as it is. An argument that is not taken is an error by its name (`names::Fail`).

pub mod data;
pub mod live;
pub mod names;
pub mod replay;
