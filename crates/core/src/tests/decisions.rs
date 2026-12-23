//! The decisions on what a side may know, from `src/engine/decisions.test.ts`.

use super::doctrine::INFILTRATING;
use super::kit::*;
use crate::ai::{assign, think};
use crate::battle::{AiAct, AiOrder, AiReason, Battle, Reject};
use crate::data::FIXED;
use crate::fx::Fx;
use crate::hex::dist;
use crate::probe::Matchup;
use crate::replay::Command;
use crate::rng::Rng;
use crate::state::*;
use crate::types::Side::{Attacker, Defender};
use crate::types::{MapId, NationId, SIDES, UnitKind};

/// Level at which the attacker observes unit number `n`.
fn seen(b: &Battle, n: usize) -> u8 {
    b.s.seen[0][n - 1]
}

fn attack(target: &str, toward: Hex) -> Command {
    Command::Attack { target: target.into(), toward }
}

fn scouted() -> Battle {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 11)], MANUAL);
    b.step();
    b
}

#[test]
fn d3_unit_losses_follow_strength_and_rout_bonus() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 12)], MANUAL); // Adjacent: they skirmish every minute.
    edit(&mut b, |s| s.units[1].str = Fx::from_int(13));
    let mut losses = 0;
    while b.s.units[1].alive {
        assert!(b.minute() < 120);
        let before = b.s.units[1].lost;
        b.step();
        let e = &b.s.units[1];
        if e.lost > before {
            assert!(e.hit_at == b.s.t || !e.alive);
            losses += 1;
        }
    }
    assert!(losses > 0);
    let (o, e) = (&b.s.units[0], &b.s.units[1]);
    // Counted in halves of a percent of the men: a whole share for strength lost, half of it for what the rout left.
    let gone = Fx::from_int(13) - e.str;
    let men = |u: UnitIx| b.item(u).men as i64;
    let near = |lost: Fx, halves: Fx, men: i64| (lost.raw() * 200 - halves.raw() * men).abs() <= 200 * 2 * losses;
    assert!(near(e.lost, gone.mul_int(2) + e.str, men(1)));
    assert!(near(o.lost, (Fx::from_int(100) - o.str).mul_int(2), men(0)));
    for side in SIDES {
        let sum = b.s.units.iter().filter(|u| u.side == side).fold(Fx::ZERO, |sum, u| sum + u.lost);
        assert_eq!(sum, b.s.sides[side as usize].lost);
    }
}

#[test]
fn d1_lost_contact_becomes_a_ghost_and_stays() {
    let mut b = scouted();
    assert_eq!(b.s.seen[0], [0, 2, 0, 0]);
    edit(&mut b, |s| put(s, 1, 24, 20)); // The observer leaves: neither the enemy nor the hex is visible.
    b.step();
    assert_eq!(seen(&b, 2), 0);
    let ghost = [Ghost { idx: hex(24, 11), t: 4 }];
    assert_eq!(b.s.ghosts[0], ghost);
    edit(&mut b, |s| s.units[1].alive = false); // Routed where nobody sees it.
    steps(&mut b, 3);
    assert_eq!(b.s.ghosts[0], ghost);
    edit(&mut b, |s| {
        s.units[1].alive = true;
        put(s, 2, 24, 18); // Seen again in another hex.
    });
    b.step();
    assert_eq!(seen(&b, 2), 2);
    assert_eq!(b.s.ghosts[0], ghost);
}

#[test]
fn d1_ghost_goes_after_90_minutes_or_when_its_hex_is_seen() {
    let leave = |s: &mut State| {
        put(s, 1, 24, 20);
        put(s, 2, 30, 26);
    };
    let mut b = scouted();
    edit(&mut b, leave);
    steps(&mut b, 90); // Minute 91: last seen 90 minutes ago.
    assert_eq!(b.s.ghosts[0], [Ghost { idx: hex(24, 11), t: 4 }]);
    b.step();
    assert_eq!(b.s.ghosts[0], []);

    let mut c = scouted();
    edit(&mut c, leave);
    steps(&mut c, 5);
    assert_eq!(c.s.ghosts[0].len(), 1);
    edit(&mut c, |s| put(s, 1, 24, 13)); // The hex is visible again, without the enemy.
    c.step();
    assert!(c.s.vis[0][hex(24, 11) as usize]);
    assert_eq!(c.s.ghosts[0], []);
}

#[test]
fn u1_identification_lasts_only_while_tracked() {
    let mut b = mini(&[(Attacker, "reg", 24, 12), (Defender, "reg", 24, 10)], MANUAL);
    b.step();
    assert_eq!(seen(&b, 2), 2); // Two hexes: identified.
    let mut look_from = |r: i32| {
        edit(&mut b, |s| put(s, 1, 24, r));
        b.step();
        seen(&b, 2)
    };
    assert_eq!(look_from(13), 2); // Three hexes, but tracked without a break.
    assert_eq!(look_from(20), 0);
    assert_eq!(look_from(13), 1); // Same hex, same distance, but a new contact.
}

#[test]
fn d2_attack_goes_toward_not_to_the_real_position() {
    let mut b = scouted();
    edit(&mut b, |s| put(s, 2, 40, 5)); // The ledger still has it at (24, 11).
    assert_eq!(b.apply(Attacker, "u1", &attack("u2", hex(24, 11))), Ok(None));
    steps(&mut b, 20); // A hex takes some 13 minutes.
    let u = &b.s.units[0];
    assert!(matches!(u.order, Some(Order::Attack { tid: 1, toward, .. }) if toward == hex(24, 11)), "{:?}", u.order);
    assert!(dist(b.map(), u.idx.unwrap(), hex(24, 11)) <= 1);
}

#[test]
fn d2_attack_is_accepted_by_own_unit_branch_and_path_only() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 11), (Attacker, "m2", 22, 16)], MANUAL);
    b.step();
    edit(&mut b, |s| {
        put(s, 2, 40, 5);
        s.units[1].alive = false; // Routed where nobody sees it.
    });
    let check = |unit, target| b.check(Attacker, unit, &attack(target, hex(24, 11))).unwrap();
    assert_eq!(check("u1", "u2"), None);
    assert_eq!(check("u3", "u2"), Some(Reject::CannotAttack)); // Artillery does not assault.
    assert_eq!(check("u1", "u4"), Some(Reject::CannotAttack)); // Own side.
}

#[test]
fn d2_aim_moves_toward_and_null_turns_it_into_a_move() {
    let mut b = scouted();
    assert_eq!(b.apply(Attacker, "u1", &attack("u2", hex(24, 11))), Ok(None));
    assert_eq!(b.aim("u1", Some(hex(24, 9))), Ok(true));
    assert_eq!(b.aim("u1", Some(hex(24, 9))), Ok(false));
    assert!(matches!(b.s.units[0].order, Some(Order::Attack { toward, .. }) if toward == hex(24, 9)));
    assert_eq!(b.aim("u1", None), Ok(true));
    assert_eq!(b.s.units[0].order, Some(Order::Move { dest: hex(24, 9) }));
    assert_eq!(b.aim("u1", Some(hex(24, 8))), Ok(false)); // Not attacking any more.
}

#[test]
fn d2b_retreat_direction_uses_known_enemies_only() {
    let retreat_to = |q, r| {
        // In fog units see one hex: u2 sees the adjacent u1, but not u3 two hexes behind.
        let mut b = mini(&[(Attacker, "reg", 24, 10), (Defender, "reg", 24, 11), (Attacker, "reg", q, r)], MANUAL);
        edit(&mut b, |s| {
            fog(s);
            s.units[1].org = Fx::from_int(10);
        });
        b.step();
        assert_eq!(b.s.seen[1][2], 0);
        assert_eq!(b.apply(Attacker, "u1", &attack("u2", hex(24, 11))), Ok(None));
        b.step();
        assert_eq!(b.s.units[1].retreat_at, 8);
        b.s.units[1].idx
    };
    assert_eq!(retreat_to(24, 13), retreat_to(2, 4));
}

// C3: what a side knows is what it saw at the start of the minute, whatever the assaults and retreats of that minute did.

/// In fog u1 attacks u2. u4 is a battery that fires on its own, u5 one under manual command, u6 infantry to be moved.
const C3_UNITS: [Put; 6] = [
    (Attacker, "reg", 24, 10),
    (Defender, "reg", 24, 11),
    (Attacker, "reg", 2, 4),
    (Attacker, "m2", 24, 3),
    (Attacker, "m2", 30, 3),
    (Attacker, "reg", 21, 12),
];

fn c3_battle() -> Battle {
    let mut b = mini(&C3_UNITS, [Commander::External, Commander::Manual]);
    b.set_manual("u5", true);
    b
}

/// Two minutes of it: the assault, the retreat of u2 if its organization is low, and the choice of a target for u4.
fn c3_world(org: i32) -> Battle {
    let mut b = c3_battle();
    edit(&mut b, |s| {
        fog(s);
        s.units[1].org = Fx::from_int(org);
        s.units[3].cool = 2;
    });
    b.step();
    assert_eq!(b.apply(Attacker, "u1", &attack("u2", hex(24, 11))), Ok(None));
    b.step();
    b
}

#[test]
fn c3_auto_fire_targets_the_last_seen_hex_in_both_worlds() {
    let (fled, held) = (c3_world(10), c3_world(60));
    assert_eq!(fled.s.units[1].retreat_at, 8);
    assert_ne!(fled.s.units[1].idx, Some(hex(24, 11)));
    assert_eq!(held.s.units[1].idx, Some(hex(24, 11)));
    let mission = |b| attacker_view(b).units.into_iter().find(|u| u.unit == 3).unwrap().mission;
    assert_eq!(mission(&fled), mission(&held));
    assert_eq!(mission(&fled).unwrap().idx, hex(24, 11));
}

#[test]
fn c3_hidden_position_and_death_do_not_change_decisions() {
    let mut s = c3_world(10).s;
    let y = s.units[1].idx.unwrap();
    assert_eq!(s.seen[0][1], 2); // Seen at (24, 11) at the start of the minute.
    // Without the rules that would let the attacker see u2 again: tracking after contact, and exposure by firing.
    (s.units[1].id_until, s.units[1].fired_at) = (-4, -396);
    let world = |change: fn(&mut State)| {
        let mut b = c3_battle();
        edit(&mut b, |x| {
            *x = s.clone();
            change(x);
        });
        b
    };
    let mut worlds = [world(|_| {}), world(|s| put(s, 2, 24, 14)), world(|s| s.units[1].alive = false)];
    let hidden = worlds.each_ref().map(|b| (b.s.units[1].idx.unwrap(), b.s.units[1].alive));
    assert_eq!(hidden, [(y, true), (hex(24, 14), true), (y, false)]);
    assert_ne!(y, hex(24, 14));

    let same = |x: [(Vec<Option<Reject>>, View); 3]| {
        assert_eq!(x[1], x[0]);
        assert_eq!(x[2], x[0]);
    };
    same(worlds.each_mut().map(|b| {
        let mut answers = Vec::new();
        for (unit, cmd) in [("u5", Command::Fire { to: y }), ("u6", Command::Move { to: hex(27, 12) })] {
            answers.push(b.check(Attacker, unit, &cmd).unwrap());
            answers.push(b.apply(Attacker, unit, &cmd).unwrap());
        }
        (answers, attacker_view(b))
    }));
    let mut compared = 0;
    for _ in 0..30 {
        let views = worlds.each_mut().map(|b| {
            b.step();
            attacker_view(b)
        });
        if views.iter().any(|v| v.seen != views[0].seen) {
            break; // In contact again: from here they do see different things.
        }
        same(views.map(|v| (Vec::new(), v)));
        compared += 1;
    }
    assert!(compared > 3);
}

// The built-in AI.

const ATTACKER_BUILTIN: [Commander; 2] = [Commander::Builtin, Commander::Manual];

#[test]
fn d1_builtin_recon_patrols_to_a_ghost() {
    // u2 sees the enemy that is 7 hexes from the reconnaissance u1, then goes away.
    let units = [(Attacker, "rec", 24, 13), (Attacker, "reg", 24, 8), (Defender, "reg", 24, 6)];
    let mut b = mini(&units, ATTACKER_BUILTIN);
    b.step();
    assert_ne!(seen(&b, 3), 0);
    assert!(b.s.vis[0][hex(24, 6) as usize]);
    edit(&mut b, |s| {
        put(s, 2, 2, 4);
        s.units[2].alive = false;
    });
    steps(&mut b, 8); // u1 decides in minute 9.
    let patrol = b.take_ai_orders().into_iter().find(|o| o.unit == 0 && matches!(o.act, AiAct::Patrol(_)));
    assert_eq!(patrol.unwrap().act, AiAct::Patrol(hex(24, 6)));
}

/// ai.ts:58-59: a battery with a full load fires on a ghost in its reach in 12 of 100 decisions, wherever the enemy is now.
#[test]
fn d1_builtin_artillery_fires_on_a_ghost_in_reach() {
    let mut b = mini(&[(Defender, "a76", 24, 20)], MANUAL);
    let (near, far) = (hex(24, 10), hex(20, 12));
    let ghosts = [hex(24, 19), near, hex(2, 2), far].map(|idx| Ghost { idx, t: 0 }); // One too close, one too far.
    edit(&mut b, |s| s.ghosts[1] = ghosts.to_vec());
    assert_eq!(b.s.seen[1], [0; 3]);
    let start = b.s.clone();
    let mut shots = [0; 2];
    for seed in 1..=200 {
        b.s = State { rng: Rng::from_seed(seed), ..start.clone() };
        let mut want = b.s.clone();
        let mut orders = vec![];
        if want.rng.chance(Fx::ratio(12, 100)) {
            let k = want.rng.below(2) as usize;
            let idx = [near, far][k];
            shots[k] += 1;
            let (men, hit) = (Fx::ZERO, Default::default());
            want.units[0].mission = Some(Mission { idx, delay: 6, left: 5, started: false, fpf: false, men, obs: false, hit });
            orders.push(AiOrder { minute: 0, unit: 0, reason: AiReason::FireOnGhost, act: AiAct::Fire(idx) });
        }
        think(&b.env, &mut b.s, &mut b.out, 0);
        assert_eq!(b.take_ai_orders(), orders, "seed {seed}");
        assert!(b.s == want, "seed {seed}");
    }
    assert!(shots.iter().all(|&n| n > 0), "{shots:?}");
}

#[test]
fn d2_builtin_attack_follows_the_ledger_and_falls_back_to_a_move() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 12)], ATTACKER_BUILTIN);
    edit(&mut b, |s| s.units[1].str = Fx::from_int(40));
    steps(&mut b, 9); // u1 decides in minute 9: a weak enemy in the next hex.
    let order = b.s.units[0].order.clone();
    assert!(matches!(order, Some(Order::Attack { tid: 1, toward, ai: true, .. }) if toward == hex(24, 12)), "{order:?}");
    edit(&mut b, |s| {
        put(s, 2, 40, 5);
        s.units[1].id_until = -4; // Contact is over, and so are the three minutes of tracking after it.
    });
    b.step();
    assert_eq!(b.s.units[0].order, Some(Order::Move { dest: hex(24, 12) }));
}

#[test]
fn c2_unidentified_contacts_differ_only_by_branch() {
    // u1 and u2 observe u4 and u5 three hexes away without identifying them. The battery u3 chooses between them.
    let world = |hidden| {
        let units = [
            (Attacker, "reg", 24, 13),
            (Attacker, "reg", 27, 13),
            (Attacker, "m2", 24, 16),
            (Defender, "reg", 24, 10),
            (Defender, hidden, 27, 10),
        ];
        let mut b = mini(&units, ATTACKER_BUILTIN);
        let log = [(); 8].map(|_| {
            b.step();
            (attacker_view(&b), b.take_ai_orders())
        });
        (b, log)
    };
    let ((inf, inf_log), (art, art_log)) = (world("reg"), world("a76"));
    assert_eq!([inf.item(4).t, art.item(4).t], [UnitKind::Inf, UnitKind::Art]); // The battles do differ.
    for b in [&inf, &art] {
        assert_eq!(b.s.seen[0], [0, 0, 0, 1, 1, 0, 0]);
    }
    assert_eq!(art_log, inf_log);
    assert_eq!(inf.s.units[2].mission.as_ref().unwrap().idx, hex(24, 10)); // Equally worth it: the lower number.
}

#[test]
fn d5_each_side_picks_its_commander() {
    // Half an hour. Returns the orders of the AI.
    let run = |commanders, manual: &[&str]| {
        let nations = [NationId::Rok, NationId::Kpa];
        let setup = Matchup { map: MapId::Dabu, nations, seed: 12345, commanders }.auto(&FIXED, 100);
        let mut b = Battle::new(&FIXED, &setup).unwrap();
        manual.iter().for_each(|id| b.set_manual(id, true));
        steps(&mut b, 30);
        let orders = b.take_ai_orders();
        (b, orders)
    };
    let of = |b: &Battle, orders: &[AiOrder], side| orders.iter().filter(|o| b.s.units[o.unit as usize].side == side).count();
    let auto = |b: &Battle, side| -> Vec<bool> {
        let guns = b.s.units.iter().zip(0..).filter(|(x, u)| x.side == side && b.item(*u).rng > 0);
        guns.map(|(x, _)| x.auto).collect()
    };

    let (b, orders) = run([Commander::Manual, Commander::Builtin], &[]);
    assert_eq!(of(&b, &orders, Attacker), 0);
    assert!(of(&b, &orders, Defender) > 0);
    assert!(auto(&b, Attacker).iter().all(|on| !on));
    assert!(auto(&b, Defender).iter().all(|on| *on));

    let (b, orders) = run([Commander::Builtin, Commander::External], &[]);
    assert!(of(&b, &orders, Attacker) > 0);
    assert_eq!(of(&b, &orders, Defender), 0);
    assert!(auto(&b, Defender).iter().all(|on| *on));

    let first = orders[0].unit;
    let id = b.s.units[first as usize].id.clone();
    let (b, orders) = run([Commander::Builtin, Commander::External], &[&id, "u11"]);
    assert!(orders.iter().all(|o| o.unit != first));
    assert!(b.item(10).rng > 0 && !b.s.units[10].auto);
}

// Infiltration. The hexes are objectives of White Horse Hill: the hill itself in front, Cheorwon in the rear.

const HILL: (i32, i32) = (21, 11);
const CHEORWON: (i32, i32) = (31, 20);

/// `mini` in which the attacker infiltrates, its units being of the regiments `grps`.
fn infiltrating(units: &[Put], grps: &[&str], commanders: [Commander; 2]) -> Battle {
    let mut b = mini(units, commanders);
    b.env.data = INFILTRATING;
    edit(&mut b, |s| s.units.iter_mut().zip(grps).for_each(|(u, grp)| u.grp = grp.to_string()));
    b
}

#[test]
fn the_first_battalion_of_a_regiment_goes_for_the_near_objective_and_the_others_for_the_deep_one() {
    let units = [(Attacker, "reg", 21, 3), (Attacker, "reg", 22, 3), (Attacker, "reg", 23, 3), (Attacker, "reg", 20, 3)];
    let mut b = infiltrating(&units, &["1", "1", "1", "2"], MANUAL);
    let rng = b.s.rng.clone();
    let targets = |b: &mut Battle| {
        assign(&b.env, &mut b.s, Attacker);
        assert_eq!(b.s.rng, rng);
        b.s.ai_tgt[0][..4].to_vec()
    };
    let (near, deep) = (Some(hex(HILL.0, HILL.1)), Some(hex(CHEORWON.0, CHEORWON.1)));
    assert_eq!(targets(&mut b), [near, deep, deep, near]);
    // The others do not take the place of a first battalion that is lost.
    b.s.units[0].alive = false;
    assert_eq!(targets(&mut b)[..2], [None, deep]);
    b.s.units[0].alive = true;
    b.env.data = &FIXED;
    assert_eq!(targets(&mut b), [near; 4]);
}

/// What `u2`, a second battalion bound for `to`, decides with a weak enemy in the next hex.
fn beside_an_enemy(infiltrates: bool, here: (i32, i32), enemy: (i32, i32), to: (i32, i32)) -> (AiReason, Option<Order>) {
    let units = [(Attacker, "reg", 2, 5), (Attacker, "reg", here.0, here.1), (Defender, "reg", enemy.0, enemy.1)];
    let mut b = infiltrating(&units, &["1", "1"], MANUAL);
    if !infiltrates {
        b.env.data = &FIXED;
    }
    b.s.units[2].str = Fx::from_int(40);
    b.step();
    assert_eq!(seen(&b, 3), 2);
    b.s.ai_tgt[0][1] = Some(hex(to.0, to.1));
    let rng = b.s.rng.clone();
    think(&b.env, &mut b.s, &mut b.out, 1);
    assert_eq!(b.s.rng, rng);
    let orders = b.take_ai_orders();
    assert_eq!(orders.len(), 1);
    (orders[0].reason, b.s.units[1].order.clone())
}

#[test]
fn an_infiltrating_battalion_passes_an_enemy_that_is_not_on_its_objective() {
    // In the open, and on an objective that is not its own.
    for (here, enemy) in [((24, 13), (24, 12)), ((21, 10), HILL)] {
        let on_the_way = Some(Order::Move { dest: hex(CHEORWON.0, CHEORWON.1) });
        assert_eq!(beside_an_enemy(true, here, enemy, CHEORWON), (AiReason::Infiltrate, on_the_way));
        assert_eq!(beside_an_enemy(false, here, enemy, CHEORWON).0, AiReason::AttackAdjacent);
    }
    let (reason, order) = beside_an_enemy(true, (21, 10), HILL, HILL);
    assert!(reason == AiReason::AttackAdjacent && matches!(order, Some(Order::Attack { tid: 2, .. })), "{reason:?} {order:?}");
}

/// A way that no contact touches stands. One that a new contact touches is changed.
#[test]
fn an_infiltrating_battalion_changes_its_way_only_for_a_contact_beside_it() {
    let units = [(Attacker, "reg", 2, 5), (Attacker, "reg", 24, 4)];
    let mut b = infiltrating(&units, &["1", "1"], MANUAL);
    b.s.ai_tgt[0][1] = Some(hex(CHEORWON.0, CHEORWON.1));
    let mut decide = |known: Option<Hex>| {
        if let Some(idx) = known {
            b.s.mem[0].set(3, Mem { idx, t: 0, ident: None });
        }
        think(&b.env, &mut b.s, &mut b.out, 1);
        (b.take_ai_orders().len(), b.s.units[1].path.clone())
    };
    let (orders, way) = decide(None);
    assert_eq!((orders, way.last()), (1, Some(&hex(CHEORWON.0, CHEORWON.1))));
    assert_eq!(decide(None), (0, way.clone()));
    assert_eq!(decide(Some(hex(2, 28))), (0, way.clone()));
    let (orders, other) = decide(Some(way[6]));
    assert!(orders == 1 && !other.contains(&way[6]) && other.last() == way.last(), "{other:?}");
}

/// `u2`, a second battalion, comes under the AI on the first step of `way`, from which it would go on to the last. Only the
/// hill is left to take, and a weak enemy may hold it.
fn taken_over_on_the_way(from: (i32, i32), way: &[(i32, i32)], enemy: bool) -> Battle {
    let units = [(Attacker, "reg", 2, 5), (Attacker, "reg", from.0, from.1), (Defender, "reg", HILL.0, HILL.1)];
    let mut b = infiltrating(&units[..2 + enemy as usize], &["1", "1"], ATTACKER_BUILTIN);
    b.set_manual("u2", true);
    let way: Vec<Hex> = way.iter().map(|&(q, r)| hex(q, r)).collect();
    assert_eq!(b.apply(Attacker, "u2", &Command::Move { to: way[0] }), Ok(None));
    b.step();
    b.set_manual("u2", false);
    let hill = b.map().obj_idx.iter().position(|&i| i == hex(HILL.0, HILL.1)).unwrap();
    edit(&mut b, |s| {
        s.units.iter_mut().filter(|u| u.side == Defender).for_each(|u| u.str = Fx::from_int(40));
        (0..s.obj_owner.len()).for_each(|k| s.obj_owner[k] = if k == hill { Defender } else { Attacker });
        let u = &mut s.units[1];
        assert_eq!(u.next, Some(way[0]));
        u.path = way[1..].to_vec();
        u.order = Some(Order::Move { dest: way[way.len() - 1] });
    });
    b
}

#[test]
fn an_infiltrating_battalion_stays_on_the_objective_it_was_stepping_on() {
    let hill = hex(HILL.0, HILL.1);
    let mut b = taken_over_on_the_way((21, 10), &[HILL, (21, 12), (21, 13)], false);
    while b.s.units[1].idx != Some(hill) {
        assert!(b.minute() < 60);
        b.step();
    }
    let u = &b.s.units[1];
    assert!(u.path.is_empty() && u.order.is_none(), "{:?} {:?}", u.path, u.order);
    steps(&mut b, 60);
    assert_eq!(b.s.units[1].idx, Some(hill));
    assert_eq!(b.s.obj_owner, [Attacker; 5]);
}

#[test]
fn an_infiltrating_battalion_stops_beside_the_enemy_on_its_objective_and_attacks() {
    let mut b = taken_over_on_the_way((21, 9), &[(21, 10), (21, 9), (21, 8)], true);
    while b.s.units[1].idx != Some(hex(21, 10)) {
        assert!(b.minute() < 60);
        b.step();
    }
    let u = &b.s.units[1];
    assert!(u.path.is_empty() && u.order.is_none(), "{:?} {:?}", u.path, u.order);
    steps(&mut b, 10);
    assert!(matches!(b.s.units[1].order, Some(Order::Attack { tid: 2, .. })), "{:?}", b.s.units[1].order);
}

/// Its old way goes on from there to another hex beside the same enemy.
#[test]
fn an_infiltrating_battalion_does_not_walk_along_the_enemy_on_its_objective() {
    let units = [(Attacker, "reg", 2, 5), (Attacker, "reg", 20, 10), (Defender, "reg", HILL.0, HILL.1)];
    let mut b = infiltrating(&units, &["1", "1"], MANUAL);
    let hill = b.map().obj_idx.iter().position(|&i| i == hex(HILL.0, HILL.1)).unwrap();
    edit(&mut b, |s| {
        s.units[2].str = Fx::from_int(40);
        (0..s.obj_owner.len()).for_each(|k| s.obj_owner[k] = if k == hill { Defender } else { Attacker });
    });
    b.step();
    assert_eq!(b.apply(Attacker, "u2", &Command::Move { to: hex(22, 10) }), Ok(None));
    b.step();
    b.set_commander(Attacker, Commander::Builtin);
    while b.s.units[1].idx != Some(hex(21, 10)) {
        assert!(b.minute() < 60);
        b.step();
    }
    let u = &b.s.units[1];
    assert!(u.next.is_none() && u.path.is_empty() && u.order.is_none(), "{:?} {:?} {:?}", u.next, u.path, u.order);
    steps(&mut b, 10);
    assert!(matches!(b.s.units[1].order, Some(Order::Attack { tid: 2, .. })), "{:?}", b.s.units[1].order);
}

/// With contacts on every side there is no way around: it decides as other infantry does.
#[test]
fn an_infiltrating_battalion_that_is_shut_in_attacks_or_waits() {
    // The strength of the battalion and that of `u5`, one of the six around it.
    let shut_in = |own, enemy| {
        let units = [(Attacker, "reg", 2, 5), (Attacker, "reg", 24, 13)];
        let map = &mini(&[], MANUAL).env.map;
        let around = map.nb[hex(24, 13) as usize].iter().map(|&i| (Defender, "reg", map.col(i), map.row(i)));
        let units: Vec<Put> = units.into_iter().chain(around).collect();
        assert_eq!(units.len(), 8);
        let mut b = infiltrating(&units, &["1", "1"], MANUAL);
        (b.s.units[1].str, b.s.units[4].str) = (Fx::from_int(own), Fx::from_int(enemy));
        b.step();
        b.s.ai_tgt[0][1] = Some(hex(CHEORWON.0, CHEORWON.1));
        think(&b.env, &mut b.s, &mut b.out, 1);
        let acts: Vec<_> = b.take_ai_orders().into_iter().map(|o| (o.reason, o.act)).collect();
        (acts, b.s.units[1].wait)
    };
    assert_eq!(shut_in(100, 20), (vec![(AiReason::AttackAdjacent, AiAct::Attack(4))], 0));
    assert_eq!(shut_in(50, 100), (vec![], 1));
}

/// As in C3: `u4` is somewhere out of sight, somewhere else, or routed, while `u2` goes past `u3`.
#[test]
fn c3_hidden_enemies_do_not_change_an_infiltration() {
    let units = [(Attacker, "reg", 2, 5), (Attacker, "reg", 24, 8), (Defender, "reg", 24, 9), (Defender, "reg", 27, 13)];
    let world = |change: fn(&mut State)| {
        let mut b = infiltrating(&units, &["1", "1"], ATTACKER_BUILTIN);
        edit(&mut b, |s| {
            fog(s);
            change(s);
        });
        b
    };
    let mut worlds = [world(|_| {}), world(|s| put(s, 4, 20, 14)), world(|s| s.units[3].alive = false)];
    let (mut compared, mut passed) = (0, 0);
    for _ in 0..60 {
        let [first, others @ ..] = worlds.each_mut().map(|b| {
            b.step();
            (attacker_view(b), b.take_ai_orders())
        });
        if others.iter().any(|(v, _)| v.seen != first.0.seen) {
            break; // From here they do see different things.
        }
        others.iter().for_each(|x| assert_eq!(*x, first));
        passed += first.1.iter().filter(|o| o.unit == 1 && o.reason == AiReason::Infiltrate).count();
        compared += 1;
    }
    assert!(compared > 20 && passed > 0, "{compared} {passed}");
}
