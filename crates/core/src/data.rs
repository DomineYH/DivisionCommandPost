//! Rule data. Rule functions take the data they need as arguments and never read `DEMO` themselves.

use crate::canon::canon_struct;
use crate::types::{Nation, RawMap, Scenario, WxDef};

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
    }
}
