//! Catches an unintended change in any result, including those the parity tests only bound (pow, line of sight). The hashes
//! are those of `FIXED`, whose values never change: a new hash means a changed rule, or a new field of the data (then only
//! `data` and `battle.*` move, which hold the hash of the data, and `view.*` if the score gets a field too). After an
//! intended one: `npm run data`.
//!
//! `fixtures/*.json`, which the parity tests read, are not made again with it (see the head of parity.rs).

use rules_core::data::FIXED;

#[test]
fn hashes_are_the_golden_ones() {
    assert_eq!(rules_core::probe::core_hashes(&FIXED), include_str!("golden_hashes.txt"));
}
