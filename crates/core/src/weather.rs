//! Weather of a battle, drawn from the scenario's climate.

use crate::battle::Env;
use crate::coef::*;
use crate::fx::Fx;
use crate::rng::Rng;
use crate::state::State;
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

/// One entry per three-hour turn from the start of the battle. The order of the draws is part of the rules.
pub fn gen_weather(scn: &Scenario, rng: &mut Rng, turns: i32) -> Vec<Wx> {
    let c = &scn.clim;
    let mut wet = false;
    (0..turns)
        .map(|i| {
            let slot = (scn.start as i32 / 3 + i) % 8;
            let h = slot as u8 * 3;
            let mut temp = Fx::from_int(c.lo) + DAY_CURVE[slot as usize].mul_int((c.hi - c.lo) as i64) + (rng.unit() - Fx::HALF).mul_int(TEMP_SPREAD);
            wet = rng.chance(if wet { c.keep } else { c.wet });
            let k = if wet {
                temp -= WET_COOLING;
                if temp <= SNOW_TEMP {
                    WxKind::Snow
                } else if rng.chance(c.heavy) {
                    WxKind::Storm
                } else {
                    WxKind::Rain
                }
            } else if FOG_HOURS.contains(&h) && rng.chance(c.fog) {
                WxKind::Fog
            } else if rng.chance(CLOUD_P) {
                WxKind::Cloud
            } else {
                WxKind::Clear
            };
            Wx { k, temp: temp.round() as i32, h }
        })
        .collect()
}

/// Weather, hour and night at tick `t`.
pub fn env_at(scn: &Scenario, weather: &[Wx], t: i32) -> (Wx, u8, bool) {
    let minute = t / TICKS_PER_MIN;
    let turn = (minute / WEATHER_TURN_MIN) as usize;
    let hour = ((scn.start as i32 + minute / 60) % 24) as u8;
    (weather[turn.min(weather.len() - 1)].clone(), hour, hour >= scn.nf || hour < scn.nt)
}

pub fn set_env(env: &Env, s: &mut State) {
    (s.wx, s.hour, s.night) = env_at(env.scn(), &s.weather, s.t);
}
