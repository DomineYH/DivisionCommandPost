//! The module hashes on the data of the product, or with the argument `fixed` on those of the tests (`golden_hashes.txt`).

use rules_core::data::{FIXED, SHIPPED};

fn main() {
    let data = match std::env::args().nth(1).as_deref() {
        None => SHIPPED,
        Some("fixed") => &FIXED,
        Some(x) => panic!("{x} is no data set"),
    };
    print!("{}", rules_core::probe::core_hashes(data));
}
