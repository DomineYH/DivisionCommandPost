//! Recovery and patrols, with the numbers of `src/engine/support.ts`.

use super::kit::*;
use crate::fx::Fx;
use crate::rng::Rng;
use crate::state::*;
use crate::support::{patrol_tick, recover_tick};
use crate::types::Side::{Attacker, Defender};

/// support.ts:63-65: organization an hour is 5 at rest, 2 on the march and 0 within ten minutes of a fight, with one more
/// within ten hexes of the headquarters, and one less in harsh cold or heat.
#[test]
fn organization_recovers_by_the_hour() {
    let far = (24, 20);
    let near = (24, 13);
    for (at, marching, fought, temp, per_hour) in [
        (far, false, false, 20, 5),
        (far, true, false, 20, 2),
        (far, false, true, 20, 0),
        (near, false, false, 20, 6),
        (near, true, false, 20, 3),
        (near, false, true, 20, 0),
        (far, false, false, -8, 4),
        (far, false, false, -7, 5),
        (far, false, false, 32, 5),
        (far, false, false, 33, 4),
        (far, false, true, 33, -1),
    ] {
        let mut b = mini(&[(Attacker, "reg", at.0, at.1), (Attacker, "hq", 24, 3)], MANUAL);
        edit(&mut b, |s| {
            s.t = 400;
            s.wx.temp = temp;
            let u = &mut s.units[0];
            u.org = Fx::from_int(50);
            u.hit_at = s.t - if fought { 39 } else { 40 };
            if marching {
                u.path = vec![hex(24, 21)];
            }
        });
        recover_tick(&b.env, &mut b.s);
        let case = format!("{at:?}, marching {marching}, fought {fought}, {temp} degrees");
        assert_eq!(b.s.units[0].org, Fx::from_int(50) + Fx::ratio(per_hour, 60), "{case}");
    }
}

/// support.ts:52-53: an infantry patrol finds a unit on its hex with 0.7 by day and is caught with 0.2, which is drawn only
/// if it has found something.
#[test]
fn a_patrol_risks_being_caught_only_when_it_finds_something() {
    let target = hex(24, 14);
    let patrol = |foe: (i32, i32), seed: u32| {
        let mut b = mini(&[(Attacker, "reg", 24, 11), (Defender, "reg", foe.0, foe.1)], MANUAL);
        edit(&mut b, |s| {
            s.rng = Rng::from_state(seed);
            s.units[0].patrol = Some(Patrol { idx: target, from: hex(24, 11), t0: s.t, eta: s.t });
        });
        patrol_tick(&b.env, &mut b.s);
        assert_eq!(b.s.units[0].patrol, None);
        b
    };
    let whole = (Fx::from_int(100), Fx::from_int(100));
    let (mut missed, mut unnoticed, mut caught) = (0, 0, 0);
    for seed in 1..=60 {
        let mut draws = Rng::from_state(seed);
        let found = draws.unit() < Fx::ratio(7, 10);
        let noticed = found && draws.unit() < Fx::ratio(2, 10);
        let b = patrol((24, 14), seed);
        let (scout, foe) = (&b.s.units[0], &b.s.units[1]);
        assert_eq!(b.s.rng, draws, "seed {seed}");
        assert_eq!(foe.id_until == b.s.t + 120, found, "seed {seed}");
        assert_eq!((scout.str, scout.org), if noticed { (Fx::from_int(96), Fx::from_int(94)) } else { whole }, "seed {seed}");
        match (found, noticed) {
            (false, _) => missed += 1,
            (true, false) => unnoticed += 1,
            (true, true) => caught += 1,
        }
    }
    assert!(missed > 0 && unnoticed > 0 && caught > 0);
    // Nobody within a hex of the place: nothing is drawn.
    let b = patrol((24, 16), 1);
    assert_eq!((b.s.rng.clone(), b.s.units[0].str), (Rng::from_state(1), whole.0));
}
