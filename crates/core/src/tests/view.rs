//! What a side is told: the boundary cases of `fog.boundary.test.ts`, the form of a contact, and the figures of own units.
//! `leaks.rs` looks for what it must not be told in whole battles.

use super::kit::*;
use crate::battle::{AiAct, AiOrder, AiReason, Battle, Event, Out, Setup, SideSetup, UnitSetup};
use crate::data::{FIXED, SHIPPED};
use crate::fx::Fx;
use crate::probe::Matchup;
use crate::replay::Command;
use crate::rng::Rng;
use crate::state::*;
use crate::types::Side::{Attacker, Defender};
use crate::types::{MapId, Nation, NationId, SIDES};
use crate::units::kill;
use crate::view::*;
use serde_json::Value;

/// Every hex that a view names.
fn hexes(v: &SideView) -> Vec<Hex> {
    let SideView { units, visible, contacts, ghosts, minute: _, wx: _, temp: _, night: _, score: _, objectives: _ } = v;
    let mut all = visible.clone();
    all.extend(contacts.iter().map(|c| c.idx).chain(ghosts.iter().map(|x| x.idx)));
    for u in units {
        all.extend(u.hex.iter().chain(&u.path).chain(u.patrol.as_ref().map(|p| &p.to)));
        match u.order {
            OwnOrder::Move { to: i } | OwnOrder::Fire { at: i } => all.push(i),
            OwnOrder::Hold | OwnOrder::Attack { .. } => {}
        }
    }
    all
}

/// Fog, and `u2` about to fall back from its trenches at (24, 11).
fn shaken(commanders: [Commander; 2]) -> Battle {
    let mut b = mini(&[(Attacker, "reg", 24, 10), (Defender, "reg", 24, 11), (Attacker, "reg", 22, 10)], commanders);
    edit(&mut b, |s| {
        fog(s);
        s.rng = Rng::from_seed(11);
        (s.units[1].org, s.units[1].ent) = (Fx::from_int(10), 540);
    });
    b
}

#[test]
fn f1_a_retreat_in_the_minute_of_the_assault_is_shown_where_it_was_observed() {
    let mut w = Served::new(shaken(MANUAL));
    let first = w.b.view(Attacker).contacts;
    assert_eq!(first.len(), 1);
    assert!(first[0].idx == hex(24, 11) && first[0].ident.as_ref().unwrap().en);
    for unit in ["u1", "u3"] {
        w.attack(Attacker, unit, first[0].no);
    }
    w.step();

    let (b, s) = (&w.b, &w.b.s);
    let real = s.units[1].idx.unwrap();
    assert!(s.units[1].alive && real != hex(24, 11) && !s.vis[0][real as usize]);
    let copy = s.mem[0].get(&1).unwrap();
    assert!(copy.idx == hex(24, 11) && copy.ident.as_ref().unwrap().en);

    let v = b.view(Attacker);
    assert_eq!(v.contacts, [ShownContact { no: first[0].no, idx: hex(24, 11), ident: copy.ident.clone() }]);
    assert!(!hexes(&v).contains(&real));
    assert_eq!(b.resolve(Attacker, first[0].no), Some((1, hex(24, 11))));
    assert!(matches!(s.units[2].order, Some(Order::Attack { tid: 1, toward, .. }) if toward == hex(24, 11)));
    assert_eq!(v.units[1].order, OwnOrder::Attack { target: first[0].no });
    let engagement = |unit| SideEvent::Engagement { at: 1, idx: hex(24, 11), unit };
    assert_eq!(w.b.take_side(Attacker).events, [engagement(0)]);
    assert_eq!(w.b.take_side(Defender).events, [engagement(0), SideEvent::RetreatMine { at: 1, idx: real, unit: 0 }]);
}

#[test]
fn an_ai_attack_is_noted_at_the_ledger_hex_or_nowhere() {
    let mut b = shaken([Commander::Builtin, Commander::Manual]);
    let (mut orders, mut notes, mut real) = (Vec::new(), Vec::new(), Vec::new());
    for _ in 0..20 {
        b.step();
        for o in b.take_ai_orders() {
            if let AiAct::Attack(target) = o.act {
                orders.push((o.minute, o.unit, target));
                real.push(b.s.units[target as usize].idx.unwrap());
            }
        }
        notes.extend(b.take_side(Attacker).ai.into_iter().filter(|n| n.act == AiKind::Attack));
        assert_eq!(b.take_side(Defender).ai, []);
    }
    // One attack, of u1 on u2, which was gone by the end of that minute.
    assert_eq!(orders.iter().map(|x| (x.1, x.2)).collect::<Vec<_>>(), [(0, 1)]);
    assert_ne!(real[0], hex(24, 11));
    assert_eq!(notes.iter().map(|n| (n.minute, n.unit)).collect::<Vec<_>>(), [(orders[0].0, 0)]);
    assert!([None, Some(hex(24, 11))].contains(&notes[0].hex), "{notes:?}");
}

/// From `fog.test.ts`, and the own unit that stands where its side did not see.
#[test]
fn events_are_picked_by_what_the_side_saw() {
    let mut b = mini(&[(Attacker, "reg", 1, 1), (Defender, "reg", 14, 15)], MANUAL);
    edit(&mut b, |s| {
        (s.t, s.minute) = (120, 30);
        s.vis.iter_mut().for_each(|x| x.fill(false));
        s.vis[0][hex(2, 2) as usize] = true;
    });
    b.out.events = vec![
        Event::Capture { obj: 1, side: Attacker }, // Told in an earlier minute.
        Event::Retreat { unit: 1, idx: hex(14, 15) },
        Event::Retreat { unit: 1, idx: hex(2, 2) },
        Event::Assault { unit: 0, target: 1, idx: hex(2, 2) },
        Event::Assault { unit: 1, target: 0, idx: hex(1, 1) },
        Event::Fire { unit: 1, idx: hex(40, 1) },
        Event::Fire { unit: 1, idx: hex(1, 1) },
        Event::Capture { obj: 0, side: Defender },
    ];
    report(&b.env, &b.s, &mut b.out, 1, 0);
    let at = 30;
    let engagement = |idx| SideEvent::Engagement { at, idx, unit: 0 };
    let taken = SideEvent::Objective { at, obj: 0, owner: Defender };
    let seen = [
        SideEvent::RetreatEnemy { at, idx: hex(2, 2) },
        engagement(hex(2, 2)),
        engagement(hex(1, 1)),
        SideEvent::Shelling { at, idx: hex(1, 1), mine: false },
        taken.clone(),
    ];
    let all = [
        SideEvent::RetreatMine { at, idx: hex(14, 15), unit: 0 },
        SideEvent::RetreatMine { at, idx: hex(2, 2), unit: 0 },
        engagement(hex(2, 2)),
        engagement(hex(1, 1)),
        SideEvent::Shelling { at, idx: hex(40, 1), mine: true },
        SideEvent::Shelling { at, idx: hex(1, 1), mine: true },
        taken,
    ];
    assert_eq!(b.take_side(Attacker).events, seen);
    assert_eq!(b.take_side(Defender).events, all);
    assert_eq!(b.take_side(Defender), SideOut::default());
}

/// A routed unit keeps its last hex, but nobody looks out from there any more.
#[test]
fn what_happens_where_an_own_unit_was_routed_is_not_told() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 30, 20)], MANUAL);
    let idx = hex(24, 13);
    let told = |b: &mut Battle| {
        b.step();
        b.out = Out::default();
        b.out.events = vec![Event::Fire { unit: 1, idx }, Event::Retreat { unit: 1, idx }];
        report(&b.env, &b.s, &mut b.out, 0, 0);
        b.take_side(Attacker).events
    };
    let seen = [SideEvent::Shelling { at: 1, idx, mine: false }, SideEvent::RetreatEnemy { at: 1, idx }];
    assert_eq!(told(&mut b), seen);

    kill(&b.env, &mut b.s, 0);
    let events = told(&mut b);
    let u = &b.s.units[0];
    assert!(!u.alive && u.idx == Some(idx) && !b.s.vis[0][idx as usize]);
    assert_eq!(events, []);

    // Its own last fight and orders are still told.
    b.out.events = vec![Event::Assault { unit: 1, target: 0, idx }];
    b.out.ai = vec![AiOrder { minute: 2, unit: 0, reason: AiReason::Withdraw, act: AiAct::Stop }];
    report(&b.env, &b.s, &mut b.out, 0, 0);
    let SideOut { events, ai } = b.take_side(Attacker);
    assert_eq!(events, [SideEvent::Engagement { at: 2, idx, unit: 0 }]);
    assert_eq!(ai.iter().map(|n| n.unit).collect::<Vec<_>>(), [0]);
}

/// Own units go by their place among the units of their side, whatever the size of the other.
#[test]
fn numbers_of_own_units_do_not_tell_how_many_the_enemy_has() {
    let units = [(Attacker, "reg", 24, 10), (Defender, "reg", 30, 20), (Defender, "reg", 24, 11)];
    let told = |more: &[Put]| {
        let mut b = mini(&[more, &units].concat(), MANUAL);
        let (u0, u2) = (more.len() as UnitIx, more.len() as UnitIx + 2);
        edit(&mut b, |s| {
            for (i, u) in s.units.iter_mut().enumerate() {
                u.id = format!("u{}", i as i32 - u0 as i32);
                u.name = u.id.clone();
            }
            (s.units[u2 as usize].org, s.units[u2 as usize].ent) = (Fx::from_int(10), 540);
        });
        assert_eq!(b.apply(Attacker, "u0", &Command::Attack { target: "u2".into(), toward: hex(24, 11) }), Ok(None));
        b.step();
        b.out.ai = vec![AiOrder { minute: 1, unit: u2, reason: AiReason::Withdraw, act: AiAct::Stop }];
        let events = b.out.events.len();
        report(&b.env, &b.s, &mut b.out, events, 0);
        (b.view(Defender), b.take_side(Defender))
    };
    let few = told(&[]);
    assert_eq!(told(&[(Attacker, "reg", 2, 4), (Attacker, "reg", 2, 6)]), few);
    let [SideEvent::Engagement { unit: 1, .. }, SideEvent::RetreatMine { unit: 1, .. }] = few.1.events[..] else {
        panic!("{:?}", few.1.events)
    };
    assert_eq!(few.1.ai.iter().map(|n| n.unit).collect::<Vec<_>>(), [1]);
}

/// By hex, and those of one hex in the order in which they were lost.
#[test]
fn ghosts_are_shown_by_hex_with_their_minute() {
    let mut b = mini(&[], MANUAL);
    let ghosts = [(hex(30, 20), 40), (hex(5, 5), 80), (hex(30, 20), 8)].map(|(idx, t)| Ghost { idx, t });
    edit(&mut b, |s| s.sight[0].ghosts = ghosts.to_vec());
    let shown: Vec<_> = b.view(Attacker).ghosts.iter().map(|x| (x.idx, x.minute)).collect();
    assert_eq!(shown, [(hex(5, 5), 20), (hex(30, 20), 10), (hex(30, 20), 2)]);
}

/// `u1` identifies `u2` and only observes `u3`.
fn two_levels() -> Battle {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 11), (Defender, "reg", 24, 10)], MANUAL);
    b.step();
    b
}

/// The type has no place for more. All fields are named here, so that a new one does not get in unnoticed.
#[test]
fn an_unidentified_contact_is_a_number_and_a_hex() {
    let v = two_levels().view(Attacker);
    let [ShownContact { no, idx, ident: None }, ShownContact { ident: Some(_), .. }] = &v.contacts[..] else {
        panic!("{:?}", v.contacts)
    };
    assert_eq!(*idx, hex(24, 10));
    assert_eq!(bytes(&v.contacts[0]), [&no.to_le_bytes()[..], &idx.to_le_bytes(), &[0]].concat());
    assert_eq!((bytes(&v.contacts[0]).len(), bytes(&v.contacts[1]).len()), (7, 14));
}

#[test]
fn a_number_that_is_no_contact_resolves_to_nothing_whatever_the_reason() {
    let mut b = two_levels();
    let numbers = |b: &Battle| b.view(Attacker).contacts.iter().map(|c| (c.no, c.idx)).collect::<Vec<_>>();
    let before = numbers(&b);
    edit(&mut b, |s| put(s, 3, 30, 20));
    b.step();
    let [(live, at)] = numbers(&b)[..] else { panic!("{:?}", numbers(&b)) };
    let retired = before.iter().map(|x| x.0).find(|no| *no != live).unwrap();
    // The ledger hex, also when the unit has gone on or is no more.
    edit(&mut b, |s| {
        put(s, 2, 35, 25);
        s.units[1].alive = false;
    });
    assert_eq!(b.resolve(Attacker, live), Some((1, at)));

    let issued = b.s.sight[0].issued;
    // `u3` and `u5` are out of sight: neither their places among the units nor their numbers as units are contacts.
    let hidden = [2, 4].into_iter().flat_map(|u| [u, u + 1]).filter(|no| *no != live);
    let mut rng = Rng::from_seed(5);
    let random: Vec<ContactNo> = (0..1000).map(|_| rng.next_u32()).filter(|no| *no != live).collect();
    let others = [retired, issued + 1, issued + 2, 0, ContactNo::MAX].into_iter();
    for no in hidden.chain(others).chain(random) {
        assert_eq!(b.resolve(Attacker, no), None, "{no}");
    }
}

/// An order as it is shown (`engineSim.ts` and the attack contacts of `replayPlayer.ts`).
#[test]
fn orders_and_paths_of_own_units() {
    let mut b = two_levels();
    let contact = b.s.sight[0].contacts.iter().find(|c| c.unit == 1).unwrap().no;
    let mission = |fpf| {
        let (idx, hit) = (hex(24, 11), Default::default());
        Mission { idx, delay: 1, left: 5, started: false, fpf, men: Fx::ZERO, obs: true, hit }
    };
    let attack = |tid| Some(Order::Attack { tid, since: 0, on: false, toward: hex(24, 11), ai: true });
    let to = hex(24, 9);
    let mut shown = |order: Option<Order>, m: Option<Mission>| {
        edit(&mut b, |s| (s.units[0].order, s.units[0].mission) = (order, m));
        b.view(Attacker).units[0].order.clone()
    };
    assert_eq!(shown(None, None), OwnOrder::Hold);
    assert_eq!(shown(Some(Order::Move { dest: to }), Some(mission(false))), OwnOrder::Move { to });
    assert_eq!(shown(attack(1), None), OwnOrder::Attack { target: contact });
    assert_eq!(shown(attack(4), None), OwnOrder::Hold); // No contact.
    assert_eq!(shown(None, Some(mission(false))), OwnOrder::Fire { at: hex(24, 11) });
    assert_eq!(shown(None, Some(mission(true))), OwnOrder::Hold);

    edit(&mut b, |s| {
        let u = &mut s.units[0];
        (u.next, u.step_ticks, u.path) = (Some(hex(24, 12)), 9, vec![to]);
    });
    assert_eq!(b.view(Attacker).units[0].path, [hex(24, 12), to]);
    edit(&mut b, |s| s.units[0].next = None);
    let u = &b.view(Attacker).units[0];
    assert_eq!((&u.path[..], u.next_hex_at), (&[to][..], None));
}

/// Times round up to the minute in which they fall, whatever their size.
#[test]
fn remaining_ticks_of_any_size_are_shown() {
    let times = |step_el: i32, step_ticks: i32, eta: i32| {
        let mut b = two_levels();
        edit(&mut b, |s| {
            let u = &mut s.units[0];
            (u.next, u.step_el, u.step_ticks) = (Some(hex(24, 12)), step_el, step_ticks);
            u.patrol = Some(Patrol { idx: hex(24, 12), from: hex(24, 13), t0: 4, eta });
        });
        let u = &b.view(Attacker).units[0];
        (u.next_hex_at.unwrap() - b.minute(), u.patrol.as_ref().unwrap().returns_at)
    };
    assert_eq!(times(0, 1, 4), (1, 1));
    assert_eq!(times(3, 7, 5), (1, 2));
    assert_eq!(times(3, 8, 8), (2, 2));
    assert_eq!(times(0, i32::MAX, i32::MAX), (1 << 29, 1 << 29));
    assert_eq!(times(0, 1, i32::MIN).1, -(1 << 29));
}

#[test]
fn next_hex_at_is_the_minute_the_unit_arrives() {
    let mut b = Battle::new(&FIXED, &dabu([Commander::Builtin; 2])).unwrap();
    let (mut arrivals, mut waits) = (0, 0);
    for _ in 0..300 {
        let before = SIDES.map(|side| b.view(side));
        b.step();
        for (old, side) in before.iter().zip(SIDES) {
            for (u, now) in old.units.iter().zip(&b.view(side).units) {
                let Some(at) = u.next_hex_at else { continue };
                // A unit that fell back or was routed broke off its step.
                let raw = &b.s.units[b.unit_ix(&u.id).unwrap() as usize];
                if raw.retreat_at == b.s.t || !raw.alive {
                    continue;
                }
                if at == b.minute() {
                    assert_eq!(now.hex, Some(u.path[0]), "{} minute {at}", u.id);
                    arrivals += 1;
                } else {
                    assert_eq!((now.hex, now.next_hex_at, now.path[0]), (u.hex, Some(at), u.path[0]), "{} minute {at}", u.id);
                    waits += 1;
                }
            }
        }
    }
    println!("next hex: {arrivals} arrivals on the minute, {waits} minutes on the way");
    assert!(arrivals > 100 && waits > 100);
}

fn nation(v: &Value) -> &'static Nation {
    FIXED.nations.iter().find(|n| format!("{:?}", n.key).to_lowercase() == *v).unwrap()
}

/// The figures of own units against those of the TypeScript server. The fixture counts in quarters.
#[test]
fn figures_of_own_units() {
    let fixture: Value = serde_json::from_str(include_str!("../../tests/fixtures/view.json")).unwrap();
    let int = |v: &Value| v.as_i64().unwrap() as i32;
    let mut rows = 0;
    for battle in fixture.as_array().unwrap() {
        let units = battle["units"].as_array().unwrap();
        let side = |x: &Value| if x[0] == "attacker" { Attacker } else { Defender };
        let put = |(i, x): (usize, &Value)| UnitSetup {
            id: i.to_string(),
            side: side(x),
            item: int(&x[1]) as u8,
            name: String::new(),
            grp: String::new(),
            idx: Some(i as Hex),
        };
        let sides = [0, 1].map(|k| SideSetup { nation: nation(&battle["nations"][k]).key, commander: Commander::Manual });
        let setup = Setup { map: MapId::Baek, seed: 1, sides, units: units.iter().enumerate().map(put).collect() };
        let mut b = Battle::new(&FIXED, &setup).unwrap();
        edit(&mut b, |s| {
            for (u, x) in s.units.iter_mut().zip(units) {
                let x = &x[2];
                let quarters = |k: usize| Fx::ratio(x[k].as_i64().unwrap(), 4);
                (u.str, u.org, u.ammo) = (quarters(0), quarters(1), quarters(2));
                u.ent = int(&x[3]) * 45;
                u.retreat_at = s.t - int(&x[4]);
                u.patrol = x[5].as_i64().map(|eta| Patrol { idx: 0, from: 0, t0: 0, eta: eta as i32 });
                (u.emplaced, u.alive) = (int(&x[6]) == 1, int(&x[7]) == 1);
            }
        });
        let mut shown = SIDES.map(|side| b.view(side).units.into_iter());
        for x in units {
            let u = shown[side(x) as usize].next().unwrap();
            let status = match x[3][6].as_str().unwrap() {
                "ok" => Status::Ok,
                "retreating" => Status::Retreating,
                _ => Status::Destroyed,
            };
            let number = |k: usize| x[3][k].as_i64().map(|n| n as i32);
            assert_eq!((Some(u.men), Some(u.men_max), Some(u.morale)), (number(0), number(1), number(2)), "{x}");
            assert_eq!((u.ammo10, u.ammo_max, Some(u.entrench as i32)), (number(3), number(4), number(5)), "{x}");
            assert_eq!((u.status, u.emplaced, u.patrol.map(|p| p.returns_at)), (status, x[3][7].as_bool(), number(8)), "{x}");
            rows += 1;
        }
    }
    println!("own units: {rows} rows");
    assert!(rows > 200);
}

/// Only whole points count, and the enemy's are the real losses of the side.
#[test]
fn losses_make_a_point_for_every_800_men() {
    let mut b = two_levels();
    edit(&mut b, |s| {
        s.sight[0].seen_loss = Fx::from_int(800) - Fx::from_raw(1);
        s.sides[0].lost = Fx::from_int(1600);
        s.sides[1].lost = Fx::ratio(48005, 10);
        s.obj_owner[0] = Attacker;
        s.units[4].alive = false;
    });
    let vp: Vec<i32> = FIXED.maps[MapId::Baek as usize].objs.iter().map(|o| o.vp).collect();
    let rest = vp[1..].iter().sum();
    let score = |objectives, enemy_losses| Score { objectives, enemy_losses, bonus: 0 };
    assert_eq!(b.view(Attacker).score, [score(vp[0], 0), score(rest, 2)]);
    assert_eq!(b.view(Defender).score, [score(rest, 0), score(vp[0], 6)]);
    let figures = |objectives, enemy_losses, strength_lost, units_destroyed| {
        Tally { objectives, enemy_losses, bonus: 0, strength_lost, units_destroyed }
    };
    assert_eq!(b.tally(), [figures(vp[0], 6, 1600, 0), figures(rest, 2, 4801, 1)]);
    assert_eq!(b.score(), [vp[0] + 6, rest + 2]);
    edit(&mut b, |s| s.sight[0].seen_loss += Fx::from_raw(1));
    assert_eq!(b.view(Attacker).score[0], score(vp[0], 1));
}

/// The points that the rules give an attacking nation (#88) are in every score from the first minute, and a nation that
/// defends has none. Both sides see them: they follow from the nations, which are public by then.
#[test]
fn an_attacking_pva_has_six_points_from_the_start() {
    use NationId::{Ija, Kpa, Pva, Rok};
    for (nations, bonus) in [([Pva, Rok], 6), ([Pva, Pva], 6), ([Rok, Pva], 0), ([Kpa, Ija], 0), ([Ija, Kpa], 0)] {
        let setup = Matchup { map: MapId::Hoeng, nations, seed: 1, commanders: MANUAL }.auto(SHIPPED, 100);
        let mut b = Battle::new(SHIPPED, &setup).unwrap();
        // Nothing is taken and nobody is lost: the defender holds the seven points of the map.
        assert_eq!(b.score(), [bonus, 7], "{nations:?}");
        assert_eq!(b.tally().map(|x| x.bonus), [bonus, 0], "{nations:?}");
        assert_eq!(b.view(Attacker).score.map(|x| x.bonus), [bonus, 0], "{nations:?}");
        assert_eq!(b.view(Defender).score.map(|x| x.bonus), [0, bonus], "{nations:?}");
        edit(&mut b, |s| {
            s.obj_owner[0] = Attacker;
            s.sides[1].lost = Fx::from_int(1600);
        });
        assert_eq!(b.score(), [4 + 2 + bonus, 3], "{nations:?}");
        assert_eq!(b.score(), b.tally().map(|x| x.objectives + x.enemy_losses + x.bonus));
    }
}

/// Before the battle a side gets the units that it handed in, at full strength, and nothing else.
#[test]
fn deployment_shows_the_units_of_the_side() {
    let setup = dabu(MANUAL);
    for side in SIDES {
        let mut own: Vec<UnitSetup> = setup.units.iter().filter(|u| u.side == side).cloned().collect();
        own[0].idx = None;
        let n = FIXED.nations.iter().find(|n| n.key == setup.sides[side as usize].nation).unwrap();
        let shown = deploy_view(n, &own);
        assert_eq!(shown.len(), own.len());
        for (u, x) in shown.iter().zip(&own) {
            let it = &n.items[x.item as usize];
            assert_eq!((&u.id, &u.name, &u.grp, u.item, u.hex), (&x.id, &x.name, &x.grp, x.item, x.idx));
            assert_eq!((u.kind, u.men, u.men_max, u.morale, u.entrench), (it.t, it.men, it.men, 100, 0));
            let ammo = (it.ammo > 0).then_some(it.ammo);
            assert_eq!((u.ammo10, u.ammo_max, u.emplaced), (ammo.map(|x| 10 * x), ammo, (it.rng > 0).then_some(true)));
            assert_eq!((u.status, &u.order, u.path.len(), u.next_hex_at), (Status::Ok, &OwnOrder::Hold, 0, None));
            assert_eq!((u.manual, &u.patrol), (false, &None));
        }
    }
}

/// A unit that found no room is shown without a hex, as lost.
#[test]
fn a_unit_that_was_not_deployed_has_no_hex() {
    let mut setup = dabu(MANUAL);
    setup.units[0].idx = None;
    let u = &Battle::new(&FIXED, &setup).unwrap().view(Attacker).units[0];
    assert_eq!((u.hex, u.status), (None, Status::Destroyed));
}
