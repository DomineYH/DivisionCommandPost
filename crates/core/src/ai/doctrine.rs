//! How a nation tends to fight, for the built-in AI alone. Nothing outside `crate::ai` can read a field: orders and combat
//! go by `Nation`.

use crate::canon::Canon;

/// Grades are 0 (low) to 2 (high). A field without a finding is `None`, which is not grade 0.
pub struct Doctrine {
    pub(in crate::ai) night_attack: Option<u8>,
    pub(in crate::ai) infiltration: Option<u8>,
    pub(in crate::ai) collapse: Option<u8>,
    /// Minutes from the call to the first round.
    pub(in crate::ai) artillery_delay_min: Option<i32>,
    pub(in crate::ai) offensive_days: Option<i32>,
    pub(in crate::ai) discretion: Option<u8>,
}

impl Doctrine {
    pub(crate) const fn new(
        night_attack: Option<u8>,
        infiltration: Option<u8>,
        collapse: Option<u8>,
        artillery_delay_min: Option<i32>,
        offensive_days: Option<i32>,
        discretion: Option<u8>,
    ) -> Doctrine {
        Doctrine { night_attack, infiltration, collapse, artillery_delay_min, offensive_days, discretion }
    }
}

/// By hand, for `canon_struct!` makes every field public.
impl Canon for Doctrine {
    fn put(&self, out: &mut Vec<u8>) {
        self.night_attack.put(out);
        self.infiltration.put(out);
        self.collapse.put(out);
        self.artillery_delay_min.put(out);
        self.offensive_days.put(out);
        self.discretion.put(out);
    }
}
