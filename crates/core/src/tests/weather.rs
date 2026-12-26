//! The clock of a battle: the hour, the night and the weather turns follow from the hour at which its scenario starts.

use crate::coef::TICKS_PER_MIN;
use crate::data::CATALOG;
use crate::rng::Rng;
use crate::types::{MapId, Scenario, WxKind};
use crate::weather::{env_at, gen_weather};
use std::collections::BTreeSet;

const TURNS: i32 = 13;

fn hoengseong() -> &'static Scenario {
    &CATALOG.scenarios[MapId::Hoeng as usize]
}

#[test]
fn hoengseong_starts_at_21_in_the_dark() {
    let weather = gen_weather(hoengseong(), &mut Rng::from_seed(1), TURNS);
    // Hour of the weather turn, hour, night.
    let at = |minute: i32| {
        let (wx, hour, night) = env_at(hoengseong(), &weather, minute * TICKS_PER_MIN);
        (wx.h, hour, night)
    };
    let want = [(21, 21, true), (0, 0, true), (6, 6, true), (6, 7, false), (15, 17, false), (18, 18, true)];
    assert_eq!([0, 180, 599, 600, 1259, 1260].map(at), want);
}

#[test]
fn the_weather_turns_of_hoengseong_keep_to_the_clock() {
    let mut fog = BTreeSet::new();
    for seed in 0..300 {
        let weather = gen_weather(hoengseong(), &mut Rng::from_seed(seed), TURNS);
        let hours: Vec<_> = weather.iter().map(|x| x.h).collect();
        assert_eq!(hours, [21, 0, 3, 6, 9, 12, 15, 18, 21, 0, 3, 6, 9]);
        fog.extend(weather.iter().filter(|x| x.k == WxKind::Fog).map(|x| x.h));
    }
    assert_eq!(fog, [3, 6].into());
}
