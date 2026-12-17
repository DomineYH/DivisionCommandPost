//! Seeded random numbers: Mulberry32, the same stream as the TypeScript engine (ADR 0001, decision 3).

use crate::fx::Fx;

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Rng(u32);

impl Rng {
    /// Seed 0 means 12345, as in the TypeScript engine.
    pub fn from_seed(seed: u32) -> Rng {
        Rng(if seed == 0 { 12345 } else { seed })
    }
    /// Restores a saved state as is, 0 included.
    pub fn from_state(state: u32) -> Rng {
        Rng(state)
    }
    pub fn state(&self) -> u32 {
        self.0
    }
    pub fn next_u32(&mut self) -> u32 {
        self.0 = self.0.wrapping_add(0x6D2B_79F5);
        let a = self.0;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        t ^ (t >> 14)
    }
    /// Uniform in [0, 1), exactly `next_u32() / 2^32`.
    pub fn unit(&mut self) -> Fx {
        Fx::from_raw(self.next_u32() as i64)
    }
    /// Uniform in `0..n`.
    pub fn below(&mut self, n: u32) -> u32 {
        ((self.next_u32() as u64 * n as u64) >> 32) as u32
    }
    /// Always draws once, even when `p` is outside [0, 1].
    pub fn chance(&mut self, p: Fx) -> bool {
        self.unit() < p
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vectors_of_the_adr() {
        let first4 = |seed| {
            let mut r = Rng::from_seed(seed);
            [r.next_u32(), r.next_u32(), r.next_u32(), r.next_u32()]
        };
        assert_eq!(first4(1), [2_693_262_067, 11_749_833, 2_265_367_787, 4_213_581_821]);
        assert_eq!(first4(12345), [4_207_900_869, 1_317_490_944, 2_079_646_450, 3_513_001_552]);
        assert_eq!(first4(0), first4(12345));
    }

    #[test]
    fn restoring_keeps_the_stream() {
        assert_eq!(Rng::from_state(0).state(), 0);
        let mut a = Rng::from_seed(7);
        a.next_u32();
        let mut b = Rng::from_state(a.state());
        assert_eq!(a.next_u32(), b.next_u32());
    }

    #[test]
    fn chance_always_draws_once() {
        for p in [Fx::from_int(-1), Fx::ZERO, Fx::ONE, Fx::from_int(2)] {
            let (mut a, mut b) = (Rng::from_seed(5), Rng::from_seed(5));
            assert_eq!(a.chance(p), p >= Fx::ONE);
            b.next_u32();
            assert_eq!(a, b);
        }
    }
}
