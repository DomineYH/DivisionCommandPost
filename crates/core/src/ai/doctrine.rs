//! How a nation tends to fight, for the built-in AI alone. Nothing outside `crate::ai` can read a field: orders and combat
//! go by `Nation`.

use crate::canon::{Canon, canon_enum};

canon_enum! {
    pub enum Grade {
        Low = 0,
        Middle = 1,
        High = 2,
    }
}

/// The data have grades as numbers. Another number does not compile there: every doctrine is a constant.
const fn grade(x: Option<u8>) -> Option<Grade> {
    match x {
        None => None,
        Some(0) => Some(Grade::Low),
        Some(1) => Some(Grade::Middle),
        Some(2) => Some(Grade::High),
        Some(_) => panic!("a grade is 0, 1 or 2"),
    }
}

/// A field without a finding is `None`, which is not the low grade.
pub struct Doctrine {
    pub(in crate::ai) night_attack: Option<Grade>,
    pub(in crate::ai) infiltration: Option<Grade>,
    pub(in crate::ai) collapse: Option<Grade>,
    /// Minutes from the call to the first round.
    pub(in crate::ai) artillery_delay_min: Option<i32>,
    pub(in crate::ai) offensive_days: Option<i32>,
    pub(in crate::ai) discretion: Option<Grade>,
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
        Doctrine {
            night_attack: grade(night_attack),
            infiltration: grade(infiltration),
            collapse: grade(collapse),
            artillery_delay_min,
            offensive_days,
            discretion: grade(discretion),
        }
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
