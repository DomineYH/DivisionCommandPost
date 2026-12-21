//! Rule data. Rule functions take the data they need as arguments and never read `DEMO`, `CATALOG` or `SHIPPED` themselves.

use crate::ai::Doctrine;
use crate::canon::canon_struct;
use crate::types::{Nation, RawMap, Scenario, WxDef};

/// `DEMO` is what the TypeScript engine reads; `CATALOG` has the values of the research (`src/api/core/catalog-notes.json`).
pub use crate::data_catalog::CATALOG;
pub use crate::data_demo::DEMO;

/// What the game plays with: the WASM build, the replay binary and the fixed replays all take it from here.
pub static SHIPPED: &DataSet = &CATALOG;

canon_struct! {
    pub struct DataSet {
        /// By `NationId`.
        pub nations: &'static [Nation],
        /// By `MapId`.
        pub scenarios: &'static [Scenario],
        /// By `WxKind`.
        pub wx: &'static [WxDef],
        /// By `MapId`.
        pub maps: &'static [RawMap],
        /// By `NationId`. Only the built-in AI can read it.
        pub doctrine: &'static [Doctrine],
    }
}
