//! Same setup and inputs, same battle, also across a save and restore in the middle of it. From
//! `src/engine/determinism.test.ts`.

use rules_core::battle::{AiReason, Battle, EndReason, Setup};
use rules_core::canon::Canon;
use rules_core::data::{DataSet, FIXED, SHIPPED};
use rules_core::decode::decode;
use rules_core::fx::Fx;
use rules_core::probe::Matchup;
use rules_core::replay::{Command, Input, TimedInput};
use rules_core::state::{Commander, Hex, Order, Unit};
use rules_core::types::{MapId, Nation, NationId, SIDES, Side};
use Commander::{Builtin, External, Manual};
use Side::{Attacker, Defender};

const SAVED: i32 = 120;
const END: i32 = 240;

fn at(q: u16, r: u16) -> Hex {
    r * 44 + q
}

fn setup(seed: u32, commanders: [Commander; 2]) -> Setup {
    Matchup { map: MapId::Baek, nations: [NationId::Rok, NationId::Pva], seed, commanders }.auto(&FIXED, 100)
}

fn battle(seed: u32) -> Battle {
    Battle::new(&FIXED, &setup(seed, [Manual; 2])).unwrap()
}

/// Moves, attacks, fire, patrols and stops, some of them refused, with changes of commander and units under manual
/// command. Attacks go to the hex where the ledger has the target when the battle of seed 7 is played; those on targets
/// that it does not have are left out.
fn script() -> Vec<TimedInput> {
    let order = |side, n: i32, cmd| Input::Order { side, unit: format!("u{n}"), cmd };
    let atk = |n, cmd| order(Attacker, n, cmd);
    let def = |n, cmd| order(Defender, n, cmd);
    let attack = |n: i32| Command::Attack { target: format!("u{n}"), toward: 0 };
    let go = |q, r| Command::Move { to: at(q, r) };
    let fire = |q, r| Command::Fire { to: at(q, r) };
    let patrol = |q, r| Command::Patrol { to: at(q, r) };
    let commander = |side, mode| Input::Commander { side, mode };
    let manual = |n: i32, on| Input::Manual { unit: format!("u{n}"), on };
    let inputs = [
        (0, atk(5, go(20, 8))),
        (0, atk(16, patrol(22, 7))),
        (0, atk(11, fire(20, 9))),
        (0, atk(15, fire(12, 20))),
        (0, commander(Defender, Builtin)),
        (5, atk(21, go(21, 9))),
        (10, atk(2, attack(31))),
        (15, atk(9, patrol(6, 12))),
        (20, atk(3, go(23, 7))),
        (30, commander(Attacker, Builtin)),
        (31, manual(3, true)),
        (40, atk(3, go(24, 8))),
        (50, manual(28, true)),
        (50, def(28, go(19, 6))),
        (70, atk(5, attack(28))),
        (80, commander(Attacker, External)),
        (90, atk(13, fire(20, 9))),
        (100, atk(4, Command::Stop)),
        (110, def(35, fire(21, 3))),
        (120, manual(3, false)),
        (130, commander(Attacker, Manual)),
        (150, atk(21, attack(40))),
        (160, def(37, patrol(12, 3))),
        (200, commander(Defender, Manual)),
        (210, atk(10, go(6, 11))),
    ];
    let mut b = battle(7);
    let mut script = Vec::new();
    for (at, mut input) in inputs {
        play(&mut b, &script, at);
        if let Input::Order { side, cmd: Command::Attack { target, toward }, .. } = &mut input {
            let s = b.state();
            let n = s.units.iter().position(|u| u.id == *target).unwrap() as u16;
            let Some(c) = s.mem[*side as usize].get(&n) else { continue };
            *toward = c.idx;
        }
        script.push(TimedInput { at, input });
    }
    script
}

/// Feeds each input in its minute, up to but without those of minute `until`. Enemies never stand in one hex.
fn play(b: &mut Battle, inputs: &[TimedInput], until: i32) {
    while b.minute() < until {
        let now = b.minute();
        inputs.iter().filter(|x| x.at == now).for_each(|x| b.feed(&x.input).unwrap());
        b.step();
        let on = |side| b.state().units.iter().filter(move |u| u.alive && u.side == side).map(|u| u.idx);
        assert!(on(Attacker).all(|a| on(Defender).all(|d| a != d)), "minute {}: enemies in one hex", b.minute());
    }
}

/// The hashes of every hour.
fn hashes(setup: &Setup, inputs: &[TimedInput]) -> Vec<String> {
    let mut b = Battle::new(&FIXED, setup).unwrap();
    let hour = |h| {
        play(&mut b, inputs, h * 60);
        b.hash()
    };
    (1..=END / 60).map(hour).collect()
}

#[test]
fn d1_the_same_setup_and_inputs_give_the_same_hashes() {
    let (setup, inputs) = (setup(7, [Manual; 2]), script());
    assert!(inputs.iter().any(|x| matches!(&x.input, Input::Order { cmd: Command::Attack { .. }, .. })));
    let first = hashes(&setup, &inputs);
    assert_eq!(hashes(&setup, &inputs), first);

    let mut bytes = Vec::new();
    (setup, inputs).put(&mut bytes);
    let (setup, inputs) = decode::<(Setup, Vec<TimedInput>)>(&bytes).unwrap();
    assert_eq!(hashes(&setup, &inputs), first);
}

#[test]
fn d2_the_seed_changes_the_battle() {
    let inputs = script();
    let last = |seed| hashes(&setup(seed, [Manual; 2]), &inputs).pop();
    assert_ne!(last(8), last(7));
    assert_eq!(battle(0).hash(), battle(12345).hash());
}

#[test]
fn d3_reading_every_minute_does_not_change_the_battle() {
    let inputs = script();
    let (mut b, mut read) = (battle(7), battle(7));
    let probes = [
        Command::Move { to: at(22, 15) },
        Command::Attack { target: "u31".into(), toward: at(21, 9) },
        Command::Fire { to: at(21, 11) },
        Command::Patrol { to: at(20, 6) },
        Command::Stop,
    ];
    let (mut ai_orders, mut contacts) = (0, 0);
    for minute in 1..=END {
        for cmd in &probes {
            for (side, unit) in [(Attacker, "u2"), (Attacker, "u11"), (Attacker, "u16"), (Defender, "u23"), (Defender, "u33")] {
                read.check(side, unit, cmd).unwrap();
            }
        }
        read.save();
        read.score();
        read.ended();
        read.hash();
        ai_orders += read.take_ai_orders().len();
        read.take_events();
        for side in SIDES {
            let shown = read.view(side);
            assert_eq!(read.view(side), shown);
            contacts += shown.contacts.len();
            shown.contacts.iter().for_each(|c| assert!(read.resolve(side, c.no).is_some()));
            assert_eq!(read.resolve(side, 0), None);
            read.take_side(side);
        }
        read.tally();
        play(&mut b, &inputs, minute);
        play(&mut read, &inputs, minute);
        assert_eq!(read.hash(), b.hash(), "minute {minute}");
    }
    assert!(ai_orders > 0 && contacts > 0);
}

#[test]
fn d7_a_restored_battle_goes_on_like_the_one_that_was_saved() {
    let inputs = script();
    let mut b = battle(7);
    play(&mut b, &inputs, SAVED);
    let s = b.state();
    // All that a state can hold is under way: a march, a mission with its losses, patrols, the AI's attack and targets,
    // contacts and ghosts.
    let any = |f: &dyn Fn(&Unit) -> bool| s.units.iter().any(f);
    assert!(any(&|u| u.alive && u.step_el > 0));
    assert!(any(&|u| u.mission.as_ref().is_some_and(|m| m.started && !m.hit.is_empty())));
    assert!(any(&|u| u.patrol.is_some()));
    assert!(any(&|u| matches!(u.order, Some(Order::Attack { ai: true, .. }))));
    assert!(s.ai_tgt[1].iter().any(Option::is_some));
    assert!(s.mem.iter().all(|m| m.iter().count() > 0) && s.ghosts.iter().all(|g| !g.is_empty()));
    assert!(s.sight.iter().all(|x| !x.contacts.is_empty() && !x.ghosts.is_empty() && x.seen_loss > Fx::ZERO));
    let issued = s.sight.each_ref().map(|x| x.issued);
    let saved = b.save();
    let mut back = Battle::restore(&FIXED, MapId::Baek, &saved).unwrap();
    b.take_side(Attacker);
    b.take_side(Defender);
    for minute in SAVED..=SAVED + 60 {
        play(&mut b, &inputs, minute);
        play(&mut back, &inputs, minute);
        for side in SIDES {
            assert_eq!((back.view(side), back.take_side(side)), (b.view(side), b.take_side(side)), "{side:?} minute {minute}");
        }
    }
    assert_ne!(b.save(), saved);
    assert_eq!(back.hash(), b.hash());
    // New contacts got the numbers after the saved ones, the same in both.
    assert!(b.state().sight.iter().zip(issued).all(|(x, n)| x.contacts.iter().any(|c| c.no > n)));
    assert_eq!(back.state().sight, b.state().sight);
}

/// Three battles of 36 hours between built-in AIs: `restore` takes every state the rules make, and writes the same bytes
/// again. A battle ends on its last minute, not before, and then stands still.
#[test]
fn d4_d8_whole_battles_are_restored_every_hour_and_end() {
    use NationId::{Kpa, Pva, Rok};
    for (map, nations) in [(MapId::Dabu, [Rok, Kpa]), (MapId::Baek, [Rok, Pva]), (MapId::Hoeng, [Pva, Rok])] {
        let setup = Matchup { map, nations, seed: 12345, commanders: [Builtin; 2] }.auto(&FIXED, 100);
        let mut b = Battle::new(&FIXED, &setup).unwrap();
        for minute in [0, 37].into_iter().chain((60..2160).step_by(60)).chain([2159, 2160]) {
            play(&mut b, &[], minute);
            assert_eq!(b.ended(), (minute == 2160).then_some(EndReason::Time));
            let bytes = b.save();
            let back = Battle::restore(&FIXED, map, &bytes).unwrap_or_else(|e| panic!("{map:?}, minute {minute}: {e:?}"));
            assert!(back.save() == bytes, "{map:?}, minute {minute}");
        }
        let last = b.save();
        b.step();
        assert!(b.save() == last);
    }
}

/// The balance values of the nations (#88) do not reach the battle: the same armies with the same seed go through the same
/// states, and only the points of the attacker differ, by as many as its nation gets.
#[test]
fn the_balance_values_of_a_nation_change_nothing_but_the_score() {
    let nations = FIXED.nations.iter().map(|n| Nation { def_credit_pct: 115, atk_points: 6, ..*n }).collect::<Vec<_>>();
    let ruled: &'static DataSet = Box::leak(Box::new(DataSet { nations: nations.leak(), ..FIXED }));
    let setup = setup(7, [Builtin; 2]);
    let [mut plain, mut other] = [&FIXED, ruled].map(|data| Battle::new(data, &setup).unwrap());
    let state = |b: &Battle| {
        let mut out = Vec::new();
        b.state().put(&mut out);
        out
    };
    for hour in 0..=36 {
        play(&mut plain, &[], hour * 60);
        play(&mut other, &[], hour * 60);
        assert!(state(&plain) == state(&other), "hour {hour}");
        let [attacker, defender] = plain.score();
        assert_eq!(other.score(), [attacker + 6, defender], "hour {hour}");
    }
    assert_eq!((plain.ended(), other.ended()), (Some(EndReason::Time), Some(EndReason::Time)));
}

/// On the data of the game, where the PVA infiltrates: the battle is saved and restored every two hours, and ends like the
/// one that was not.
#[test]
fn d7_a_battle_with_infiltration_goes_on_after_a_restore() {
    let nations = [NationId::Pva, NationId::Rok];
    let setup = Matchup { map: MapId::Hoeng, nations, seed: 12345, commanders: [Builtin; 2] }.auto(SHIPPED, 100);
    let [mut b, mut back] = [(); 2].map(|_| Battle::new(SHIPPED, &setup).unwrap());
    while b.ended().is_none() {
        if b.minute() % 120 == 0 {
            back = Battle::restore(SHIPPED, MapId::Hoeng, &back.save()).unwrap();
        }
        b.step();
        back.step();
    }
    assert!(b.take_ai_orders().iter().any(|o| o.reason == AiReason::Infiltrate));
    assert_eq!(back.hash(), b.hash());
}
