//! Weather of a battle, drawn from the scenario's climate.

use crate::fx::Fx;
use crate::rng::Rng;
use crate::types::{Scenario, Wx, WxKind};

/// Warmth over the day for hours 0, 3, .., 21: `0.5 - 0.5 cos(2 pi (h - 3) / 24)` (ADR 0001, decision 2).
const DAY_CURVE: [Fx; 8] = [
    Fx::from_raw(628_983_398),
    Fx::from_raw(0),
    Fx::from_raw(628_983_398),
    Fx::from_raw(2_147_483_648),
    Fx::from_raw(3_665_983_898),
    Fx::from_raw(4_294_967_296),
    Fx::from_raw(3_665_983_898),
    Fx::from_raw(2_147_483_648),
];

/// One entry per three-hour turn from 06:00. The order of the draws is part of the rules.
pub fn gen_weather(scn: &Scenario, rng: &mut Rng, turns: usize) -> Vec<Wx> {
    let c = &scn.clim;
    let mut wet = false;
    (0..turns)
        .map(|i| {
            let slot = (2 + i) % 8;
            let h = slot as u8 * 3;
            let mut temp = Fx::from_int(c.lo) + DAY_CURVE[slot].mul_int((c.hi - c.lo) as i64) + (rng.unit() - Fx::HALF).mul_int(2);
            wet = rng.chance(if wet { c.keep } else { c.wet });
            let k = if wet {
                temp -= Fx::from_int(3);
                if temp <= Fx::ONE {
                    WxKind::Snow
                } else if rng.chance(c.heavy) {
                    WxKind::Storm
                } else {
                    WxKind::Rain
                }
            } else if (h == 3 || h == 6) && rng.chance(c.fog) {
                WxKind::Fog
            } else if rng.chance(Fx::ratio(35, 100)) {
                WxKind::Cloud
            } else {
                WxKind::Clear
            };
            Wx { k, temp: temp.round() as i32, h }
        })
        .collect()
}
