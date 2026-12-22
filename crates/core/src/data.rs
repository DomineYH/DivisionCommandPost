//! Rule data. Rule functions take the data they need as arguments and never read `FIXED`, `CATALOG` or `SHIPPED` themselves.

use crate::ai::Doctrine;
use crate::canon::canon_struct;
use crate::types::{Nation, RawMap, Scenario, WxDef};

/// `CATALOG` has the values of the research (`src/api/core/catalog-notes.json`).
pub use crate::data_catalog::CATALOG;
/// `FIXED` is for tests alone: its values never change, so a hash or a figure that moves there means a changed rule.
#[cfg(feature = "fixed")]
pub use crate::data_fixed::FIXED;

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
