//! Rules core shared by the server (native) and the browser (WASM).
//! Integer and fixed-point arithmetic only: no floating point, so every target
//! produces the same bytes.

pub mod canon;
pub mod data;
mod data_demo;
pub mod deploy;
pub mod fx;
pub mod hex;
pub mod rng;
pub mod types;
pub mod weather;

use sha2::{Digest, Sha256};

/// SplitMix64: wrapping integer ops only.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
}

const SMOKE_SEED: u64 = 22;
const SMOKE_STEPS: usize = 10_000;

/// Determinism smoke test: a seeded integer calculation, hashed with SHA-256 (hex).
pub fn smoke_hash() -> String {
    let mut rng = Rng(SMOKE_SEED);
    let mut acc: i64 = 0;
    let mut bytes = Vec::with_capacity(SMOKE_STEPS * 8);
    for _ in 0..SMOKE_STEPS {
        let roll = (rng.next() % 6) as i64 + 1;
        let strength = (rng.next() % 3000) as i64;
        acc = acc.wrapping_mul(31).wrapping_add(strength * roll / 7 - acc / 3);
        bytes.extend_from_slice(&acc.to_le_bytes());
    }
    Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = smokeHash)]
pub fn smoke_hash_wasm() -> String {
    smoke_hash()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_hash_is_stable_sha256_hex() {
        let h = smoke_hash();
        assert_eq!(h, smoke_hash());
        assert_eq!(h.len(), 64);
        assert!(h.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    }
}
