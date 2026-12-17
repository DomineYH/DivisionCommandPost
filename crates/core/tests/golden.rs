//! Catches an unintended change in any result, including those the parity tests only bound (pow, line of sight).
//! After an intended one: `cargo run -p rules-core --example core_hashes > crates/core/tests/golden_hashes.txt`.

#[test]
fn hashes_are_the_golden_ones() {
    assert_eq!(rules_core::probe::core_hashes(), include_str!("golden_hashes.txt"));
}
