//! Rule data. Rule functions take the data they need as arguments and never read `DEMO` or `CATALOG` themselves.

use crate::ai::Doctrine;
use crate::canon::canon_struct;
use crate::types::{Nation, RawMap, Scenario, WxDef};

/// `DEMO` is what the TypeScript engine reads; `CATALOG` has the values of the research (`src/api/core/catalog-notes.json`).
pub use crate::data_catalog::CATALOG;
pub use crate::data_demo::DEMO;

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
