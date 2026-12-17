//! Q31.32 fixed point. Every rounding is half-up (toward +inf); every narrowing is range-checked (ADR 0001, decision 1).

use std::ops::{Add, AddAssign, Div, Mul, Neg, Sub, SubAssign};

const FRAC: u32 = 32;

/// `raw / 2^32`, in `[-2^31, 2^31 - 2^-32]`.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Default, Debug)]
pub struct Fx(i64);

/// `floor(n / d + 1/2)`.
const fn half_up(n: i128, d: i128) -> i128 {
    assert!(d != 0, "division by zero");
    let (n, d) = if d < 0 { (-n, -d) } else { (n, d) };
    (2 * n + d).div_euclid(2 * d)
}

// `as i64` alone would truncate silently; overflow-checks does not cover casts.
const fn narrow(x: i128) -> i64 {
    assert!(x >= i64::MIN as i128 && x <= i64::MAX as i128, "fixed-point overflow");
    x as i64
}

/// `n / d` rounded half-up: JS `Math.round(n / d)`.
pub const fn round_div(n: i64, d: i64) -> i64 {
    narrow(half_up(n as i128, d as i128))
}

impl Fx {
    pub const ZERO: Fx = Fx(0);
    pub const HALF: Fx = Fx(1 << (FRAC - 1));
    pub const ONE: Fx = Fx(1 << FRAC);

    pub const fn from_raw(raw: i64) -> Fx {
        Fx(raw)
    }
    pub const fn raw(self) -> i64 {
        self.0
    }
    pub const fn from_int(i: i32) -> Fx {
        Fx((i as i64) << FRAC)
    }
    /// The way to write a decimal constant: 0.85 is `Fx::ratio(85, 100)`.
    pub const fn ratio(n: i64, d: i64) -> Fx {
        Fx::ratio_wide(n as i128, d as i128)
    }
    /// `ratio` of numbers below 2^94, for a fraction brought to a common denominator.
    pub const fn ratio_wide(n: i128, d: i128) -> Fx {
        Fx(narrow(half_up(n << FRAC, d)))
    }
    pub const fn mul_int(self, k: i64) -> Fx {
        Fx(narrow(self.0 as i128 * k as i128))
    }
    pub const fn div_int(self, k: i64) -> Fx {
        Fx(narrow(half_up(self.0 as i128, k as i128)))
    }
    pub const fn floor(self) -> i64 {
        self.0 >> FRAC
    }
    pub const fn ceil(self) -> i64 {
        narrow(-(-(self.0 as i128) >> FRAC))
    }
    /// JS `Math.round`: -2.5 rounds to -2.
    pub const fn round(self) -> i64 {
        narrow(half_up(self.0 as i128, 1 << FRAC))
    }
}

impl Add for Fx {
    type Output = Fx;
    fn add(self, o: Fx) -> Fx {
        Fx(self.0.checked_add(o.0).expect("fixed-point overflow"))
    }
}

impl Sub for Fx {
    type Output = Fx;
    fn sub(self, o: Fx) -> Fx {
        Fx(self.0.checked_sub(o.0).expect("fixed-point overflow"))
    }
}

impl Neg for Fx {
    type Output = Fx;
    fn neg(self) -> Fx {
        Fx(self.0.checked_neg().expect("fixed-point overflow"))
    }
}

impl Mul for Fx {
    type Output = Fx;
    fn mul(self, o: Fx) -> Fx {
        Fx(narrow((self.0 as i128 * o.0 as i128 + (1 << (FRAC - 1))) >> FRAC))
    }
}

impl Div for Fx {
    type Output = Fx;
    fn div(self, o: Fx) -> Fx {
        Fx::ratio(self.0, o.0)
    }
}

impl AddAssign for Fx {
    fn add_assign(&mut self, o: Fx) {
        *self = *self + o;
    }
}

impl SubAssign for Fx {
    fn sub_assign(&mut self, o: Fx) {
        *self = *self - o;
    }
}

/// `C[j] = 2^(2^-(j+1))` in Q1.63. The integers are normative (ADR 0001, decision 2).
const C: [u64; 40] = [
    0xB504F333_F9DE6484, 0x9837F051_8DB8A96F, 0x8B95C1E3_EA8BD6E6, 0x85AAC367_CC487B14,
    0x82CD8698_AC2BA1D6, 0x8164D1F3_BC030772, 0x80B1ED4F_D999AB6B, 0x8058D7D2_D5E5F6B0,
    0x802C6436_D0E04F50, 0x8016302F_17467627, 0x800B179C_82028FCF, 0x80058BAF_7FEE3B5C,
    0x8002C5D0_0FDCFCB6, 0x800162E6_1BED4A48, 0x8000B172_92F702A3, 0x800058B9_2ABBAE01,
    0x80002C5C_8DADE4D6, 0x8000162E_44EAF635, 0x80000B17_21FA7C17, 0x8000058B_90DE7E4C,
    0x800002C5_C8678F36, 0x80000162_E431DB9F, 0x800000B1_721872D0, 0x80000058_B90C1AA8,
    0x8000002C_5C8605A4, 0x80000016_2E4300E6, 0x8000000B_17217FF8, 0x80000005_8B90BFDD,
    0x80000002_C5C85FE6, 0x80000001_62E42FF1, 0x80000000_B17217F8, 0x80000000_58B90BFB,
    0x80000000_2C5C85FD, 0x80000000_162E42FE, 0x80000000_0B17217E, 0x80000000_058B90BE,
    0x80000000_02C5C85E, 0x80000000_0162E42E, 0x80000000_00B17216, 0x80000000_0058B90A,
];

/// `r^0.9`, with `r` clamped to `[2^-16, 2^16]`.
pub fn pow09(r: Fx) -> Fx {
    exp2(nine_tenths_log2(r))
}

/// `r^-0.9`, with `r` clamped to `[2^-16, 2^16]`.
pub fn pow_neg09(r: Fx) -> Fx {
    exp2(-nine_tenths_log2(r))
}

/// `0.9 * log2(r)` with 40 fraction bits, truncated toward zero.
fn nine_tenths_log2(r: Fx) -> i64 {
    let x = r.0.clamp(1 << 16, 1 << 48) as u64;
    let z = x.leading_zeros();
    let mut m = x << z;
    let mut f: i64 = 0;
    for _ in 0..40 {
        let sq = m as u128 * m as u128;
        let b = sq >> 127;
        f = 2 * f + b as i64;
        m = (sq >> (63 + b)) as u64;
    }
    let l = (31 - z as i64) * (1 << 40) + f;
    9 * l / 10
}

/// `2^y` for `y` with 40 fraction bits.
fn exp2(y: i64) -> Fx {
    let (int, frac) = (y >> 40, y & ((1 << 40) - 1));
    let mut p = 1u128 << 63;
    for k in 1..=40 {
        if frac >> (40 - k) & 1 == 1 {
            p = (p * C[k - 1] as u128) >> 63;
        }
    }
    Fx(narrow(((p + (1 << (30 - int))) >> (31 - int)) as i128))
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: Fx = Fx(i64::MIN);
    const MAX: Fx = Fx(i64::MAX);

    #[test]
    fn decimals_round_half_up() {
        assert_eq!(Fx::ratio(8, 10).raw(), 3_435_973_837);
        assert_eq!(Fx::ratio(-25, 10).raw(), -10_737_418_240);
        assert_eq!(Fx::ratio(25, -10).raw(), -10_737_418_240);
        assert_eq!(Fx::ratio(1, 3).raw(), 1_431_655_765);
        // Exact ties: half a raw unit goes up for either sign.
        assert_eq!(Fx(1).div_int(2).raw(), 1);
        assert_eq!(Fx(-1).div_int(2).raw(), 0);
        assert_eq!((Fx(1) * Fx::HALF).raw(), 1);
        assert_eq!((Fx(-1) * Fx::HALF).raw(), 0);
        assert_eq!((Fx(-3) / Fx::from_int(2)).raw(), -1);
    }

    #[test]
    fn to_integers_like_js() {
        let x = Fx::ratio(-25, 10);
        assert_eq!((x.floor(), x.ceil(), x.round()), (-3, -2, -2));
        let x = Fx::ratio(25, 10);
        assert_eq!((x.floor(), x.ceil(), x.round()), (2, 3, 3));
        assert_eq!((round_div(-5, 2), round_div(5, 2), round_div(7, -2), round_div(-7, 3)), (-2, 3, -3, -2));
    }

    #[test]
    fn range_ends() {
        assert_eq!((MAX.round(), MAX.ceil(), MAX.floor()), (2_147_483_648, 2_147_483_648, 2_147_483_647));
        assert_eq!((MIN.round(), MIN.ceil(), MIN.floor()), (-2_147_483_648, -2_147_483_648, -2_147_483_648));
        assert_eq!(Fx::from_int(i32::MIN), MIN);
        assert_eq!(MAX / Fx::ONE, MAX);
        assert_eq!(MIN * Fx::ONE, MIN);
    }

    #[test]
    fn overflow_panics_instead_of_truncating() {
        let panics = |f: fn() -> Fx| std::panic::catch_unwind(f).is_err();
        assert!(panics(|| MAX * Fx::from_int(2)));
        assert!(panics(|| MIN * MIN));
        assert!(panics(|| MAX.mul_int(2)));
        assert!(panics(|| MIN.div_int(-1)));
        assert!(panics(|| MAX / Fx::HALF));
        assert!(panics(|| Fx::ONE / Fx::ZERO));
        assert!(panics(|| Fx::ratio(1 << 31, 1)));
        assert!(panics(|| MAX + Fx(1)));
        assert!(panics(|| MIN - Fx(1)));
        assert!(panics(|| -MIN));
    }

    #[test]
    fn pow_vectors_of_the_adr() {
        for (r, pos, neg) in [
            (4_294_967_296, 4_294_967_296, 4_294_967_296),
            (8_589_934_592, 8_014_692_369, 2_301_615_985),
            (2_147_483_648, 2_301_615_985, 8_014_692_369),
            (493_921_239, 613_179_910, 30_083_738_500),
            (6_442_450_944, 6_186_456_940, 2_981_794_629),
            (12_884_901_888, 11_544_336_851, 1_597_904_177),
            (40_286_793_236, 32_206_417_298, 572_766_101),
            (249_108_103_168, 165_975_908_858, 111_141_094),
            (1_675_037_245_440, 922_397_267_143, 19_998_698),
            (0, 198_668, 92_852_114_613_558),
            (281_474_976_710_656, 92_852_114_613_558, 198_668),
            (i64::MAX, 92_852_114_613_558, 198_668),
        ] {
            assert_eq!((pow09(Fx(r)).raw(), pow_neg09(Fx(r)).raw()), (pos, neg), "r raw {r}");
        }
        // The final sum does not fit u64 here.
        assert_eq!(pow09(Fx(9_277_642_512)).raw(), 8_589_934_592);
        assert_eq!(pow_neg09(Fx(9_277_642_513)).raw(), 2_147_483_648);
    }
}
