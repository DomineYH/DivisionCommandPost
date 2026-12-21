//! Nothing of the enemy gets out but what the side observes: the checks of `fog.engine.test.ts` on the output of the core.

use super::kit::*;
use crate::battle::{Battle, Event};
use crate::data::FIXED;
use crate::fx::Fx;
use crate::replay::Command;
use crate::rng::Rng;
use crate::state::*;
use crate::types::Side::{Attacker, Defender};
use crate::types::{SIDES, Side};
use crate::view::*;
use std::collections::BTreeSet;

#[derive(Default, Debug)]
struct Checked {
    contacts: usize,
    unidentified: usize,
    /// Ghosts held against the contacts of the minute they are from.
    ghosts: usize,
    events: usize,
    enemy_events: usize,
    notes: usize,
}

/// What `side` is told after a minute against the state. `raw` are all events of the minute, `then` the contacts' hexes of
/// every minute so far.
fn check(b: &Battle, side: Side, out: &SideOut, raw: &[Event], then: &mut Vec<Vec<Hex>>, sum: &mut Checked) {
    let (s, k, v) = (&b.s, side as usize, b.view(side));
    let label = format!("{side:?} minute {}", s.minute);

    // 1. As many contacts as living enemy units under observation.
    let enemies = || s.units.iter().zip(&s.seen[k]).filter(|(u, _)| u.side != side);
    assert_eq!(v.contacts.len(), enemies().filter(|(u, seen)| u.alive && **seen > 0).count(), "{label}");
    // 2. Each is the copy in the ledger, at the level at which the unit is observed. The unit itself may have moved on.
    let mut units = BTreeSet::new();
    for c in &v.contacts {
        let (unit, idx) = b.resolve(side, c.no).unwrap();
        let e = &s.units[unit as usize];
        assert!(e.side != side && e.alive && units.insert(unit), "{label}");
        let copy = s.mem[k].get(&unit).unwrap();
        assert_eq!((c.idx, idx, &c.ident), (copy.idx, copy.idx, &copy.ident), "{label}");
        assert_eq!(s.seen[k][unit as usize], if c.ident.is_some() { 2 } else { 1 }, "{label}");
        sum.unidentified += c.ident.is_none() as usize;
    }
    sum.contacts += v.contacts.len();
    // 3. A ghost is where a contact was shown at its time.
    then.push(v.contacts.iter().map(|c| c.idx).collect());
    for x in &v.ghosts {
        assert!(then[x.minute as usize].contains(&x.idx), "{label}: {x:?}");
    }
    sum.ghosts += v.ghosts.len();
    // 4. The visible hexes are those the side's units see.
    let visible: Vec<Hex> = (0..s.vis[k].len()).filter(|&i| s.vis[k][i]).map(|i| i as Hex).collect();
    assert_eq!(v.visible, visible, "{label}");

    // 5. Events and notes name own units only, and an enemy's only show where the side sees or stands.
    let own: Vec<UnitIx> = (0..).zip(&s.units).filter(|(_, u)| u.side == side).map(|(n, _)| n).collect();
    let stands = |i: Hex| s.units.iter().any(|u| u.side == side && u.alive && u.idx == Some(i));
    let sees = |i: Hex| s.vis[k][i as usize] || stands(i);
    let happened = |f: &dyn Fn(&Event) -> bool| assert!(raw.iter().any(f), "{label}: {out:?}");
    for e in &out.events {
        match *e {
            SideEvent::Engagement { at, idx, unit } => {
                let n = own[unit as usize];
                assert_eq!(at, s.minute);
                happened(&|e| match *e {
                    Event::Assault { unit, target, idx: i } | Event::Ambush { unit, target, idx: i } => {
                        i == idx && (unit == n || target == n)
                    }
                    _ => false,
                });
            }
            SideEvent::RetreatMine { idx, unit, .. } => {
                let n = own[unit as usize];
                happened(&|e| *e == Event::Retreat { unit: n, idx });
            }
            SideEvent::Shelling { mine: false, idx, .. } | SideEvent::RetreatEnemy { idx, .. } => {
                assert!(sees(idx), "{label}");
                sum.enemy_events += 1;
            }
            SideEvent::Shelling { .. } | SideEvent::Objective { .. } => {}
        }
    }
    sum.events += out.events.len();
    for n in &out.ai {
        assert!((n.unit as usize) < own.len(), "{label}");
        if n.act == AiKind::Attack {
            assert!(n.hex.is_none_or(|i| s.mem[k].iter().any(|(_, c)| c.idx == i)), "{label}: {n:?}");
        }
    }
    sum.notes += out.ai.len();

    // 6. No id or name of an enemy unit anywhere. Some names are in use on both sides.
    let text = format!("{v:?}{out:?}");
    let names: BTreeSet<&str> = own.iter().map(|&n| s.units[n as usize].name.as_str()).collect();
    for (e, _) in enemies() {
        assert!(!text.contains(&format!("{:?}", e.id)), "{label}: {}", e.id);
        assert!(names.contains(e.name.as_str()) || !text.contains(&e.name), "{label}: {}", e.name);
    }
    let strings = |u: &Unit| (u.id.clone(), u.name.clone(), u.grp.clone());
    let shown: Vec<_> = v.units.into_iter().map(|u| (u.id, u.name, u.grp)).collect();
    assert_eq!(shown, own.iter().map(|&n| strings(&s.units[n as usize])).collect::<Vec<_>>(), "{label}");
}

#[test]
fn invariants_each_side_is_shown_only_what_it_observes() {
    let mut b = Battle::new(&FIXED, &dabu([Commander::Builtin; 2])).unwrap();
    let mut then = [Vec::new(), Vec::new()];
    let mut sums = [Checked::default(), Checked::default()];
    for minute in 0..=300 {
        if minute > 0 {
            b.step();
        }
        let raw = b.take_events();
        for side in SIDES {
            let out = b.take_side(side);
            check(&b, side, &out, &raw, &mut then[side as usize], &mut sums[side as usize]);
        }
    }
    assert_eq!((b.minute(), b.ended()), (300, None));
    println!("301 minutes, attacker {:?}, defender {:?}", sums[0], sums[1]);
    for x in &sums {
        assert!(x.contacts > x.unidentified && x.unidentified > 0 && x.ghosts > 0 && x.enemy_events > 0 && x.notes > 0);
    }
}

/// Everything that the side does not know is replaced, every quarter of an hour of a battle.
#[test]
fn the_view_does_not_read_the_enemy_units() {
    let mut b = Battle::new(&FIXED, &dabu([Commander::Builtin; 2])).unwrap();
    let mut contacts = [0, 0];
    for _ in 0..20 {
        steps(&mut b, 15);
        for side in SIDES {
            let (k, foe) = (side as usize, side.foe() as usize);
            let (shown, saved) = (bytes(&b.view(side)), b.s.clone());
            contacts[k] += b.view(side).contacts.len();
            let mut rng = Rng::from_seed(b.minute() as u32);
            let s = &mut b.s;
            let hexes = s.vis[k].len() as u32;
            for (n, u) in s.units.iter_mut().enumerate() {
                if u.side == side {
                    // Facts about the enemy that the rules keep with the unit.
                    (u.id_until, u.reveal_until) = (s.t + 40, s.t + 40);
                    if let Some(m) = &mut u.mission {
                        (m.men, m.obs, m.hit) = (Fx::from_int(77), !m.obs, Default::default());
                    }
                    continue;
                }
                let i = rng.below(hexes) as Hex;
                (u.id, u.name, u.grp) = (format!("x{n}"), format!("name {n}"), format!("group {n}"));
                (u.item, u.idx) = (rng.below(5) as u8, Some(i));
                (u.str, u.org, u.ammo) = (rng.unit().mul_int(100), rng.unit().mul_int(100), rng.unit());
                (u.ent, u.alive, u.emplaced, u.manual) = (rng.below(541) as i32, !u.alive, !u.emplaced, !u.manual);
                (u.next, u.step_el, u.step_ticks, u.path) = (Some(i), 1, 9, vec![i; 3]);
                u.order = Some(Order::Move { dest: i });
                u.patrol = Some(Patrol { idx: i, from: i, t0: 0, eta: 9 });
                (u.retreat_at, u.fired_at, u.lost) = (s.t, s.t, Fx::from_int(900));
            }
            s.rng = rng;
            let nation = s.sides[k].nation;
            s.sides[foe] = SideState { nation, commander: Commander::Manual, lost: Fx::from_int(9999), kills: 9 };
            s.sides[k].kills += 5;
            s.weather.reverse();
            s.seen.iter_mut().for_each(|x| x.fill(2));
            (s.mem, s.ghosts, s.ai_tgt) = Default::default();
            s.vis[foe].fill(true);
            s.sight[foe] = Sight::default();
            assert!(bytes(&b.view(side)) == shown, "{side:?} minute {}", b.minute());
            b.s = saved;
        }
    }
    assert!(contacts.iter().all(|n| *n > 0));
}

/// The small battle of `fog.engine.test.ts`. The attacker never sees the last unit.
fn small(target: &'static str, hidden: Put) -> Served {
    let units = [
        (Attacker, "reg", 24, 8),
        (Attacker, "m3", 24, 3),
        (Attacker, "rec", 12, 6),
        (Defender, target, 24, 10),
        (Defender, "reg", 30, 14),
        (Defender, "hq", 20, 20),
        hidden,
    ];
    Served::new(place(&units, MANUAL, 11))
}

/// What the attacker is told every minute, and how it observes `watched`. `orders` come after the minute is shown.
fn run(w: &mut Served, watched: usize, orders: impl Fn(&mut Served, i32)) -> (Vec<Vec<u8>>, Vec<u8>) {
    let told = |w: &mut Served| [bytes(&w.b.view(Attacker)), bytes(&w.b.take_side(Attacker))].concat();
    let (mut all, mut seen) = (vec![told(w)], vec![w.b.s.seen[0][watched]]);
    for minute in 0..120 {
        orders(w, minute);
        w.step();
        all.push(told(w));
        seen.push(w.b.s.seen[0][watched]);
    }
    (all, seen)
}

fn assert_same(a: &[Vec<u8>], b: &[Vec<u8>]) {
    assert_eq!((a.len(), b.len()), (121, 121));
    assert_eq!(a.iter().zip(b).position(|(a, b)| a != b), None, "the first minute told differently");
}

#[test]
fn two_worlds_a_unit_never_seen_changes_no_view() {
    let busy = |w: &mut Served, minute| match minute {
        3 => {
            let to = w.b.view(Attacker).contacts[0].idx;
            w.order(Attacker, "u2", Command::Fire { to });
        }
        5 => w.order(Attacker, "u3", Command::Move { to: hex(18, 9) }),
        8 => {
            let no = w.b.view(Attacker).contacts[0].no;
            w.attack(Attacker, "u1", no);
        }
        _ => {}
    };
    let (mut a, mut b) = (small("reg", (Defender, "reg", 40, 28)), small("reg", (Defender, "a76", 3, 27)));
    assert_ne!(a.b.item(6).t, b.b.item(6).t);
    assert_ne!(a.b.item(6).men, b.b.item(6).men);
    let ((told, seen), (other, other_seen)) = (run(&mut a, 6, busy), run(&mut b, 6, busy));
    assert_same(&told, &other);
    assert!(seen.iter().chain(&other_seen).all(|x| *x == 0));
    assert!(a.b.s.sides.iter().all(|x| x.lost > Fx::ZERO)); // There was a fight.
}

/// `u4` drives off while it is under attack, and in minute 60, long out of sight, goes one way or the other.
#[test]
fn chase_a_lost_target_tells_nothing_more() {
    let chase = |q, r| {
        move |w: &mut Served, minute| match minute {
            1 => w.order(Defender, "u4", Command::Move { to: hex(38, 10) }),
            3 => {
                let no = w.b.view(Attacker).contacts[0].no;
                assert_eq!(w.b.resolve(Attacker, no).unwrap().0, 3);
                w.attack(Attacker, "u1", no);
            }
            60 => w.order(Defender, "u4", Command::Move { to: hex(q, r) }),
            _ => {}
        }
    };
    let [mut a, mut b] = [(); 2].map(|_| small("t34", (Defender, "reg", 40, 28)));
    let ((told, seen), (other, other_seen)) = (run(&mut a, 3, chase(42, 3)), run(&mut b, 3, chase(34, 26)));
    assert_same(&told, &other);
    assert_ne!(a.b.s.units[3].idx, b.b.s.units[3].idx);
    let lost = seen.iter().skip(4).position(|x| *x == 0).unwrap() + 4;
    assert!(lost < 60, "{lost}");
    assert!(seen[lost..].iter().chain(&other_seen[lost..]).all(|x| *x == 0));
    assert!(!matches!(a.b.s.units[0].order, Some(Order::Attack { .. })));
}
