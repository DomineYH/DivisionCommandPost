//! The batch of `examples/balance.rs`: the same seeds give the same games on any number of threads.

#[path = "../examples/balance/batch.rs"]
mod batch;

use batch::{CREDITS, Game, Job, Results, run, verdicts};
use rules_core::data::SHIPPED;
use rules_core::deploy::ai_pick;
use rules_core::probe::Matchup;
use rules_core::state::Commander;
use rules_core::types::{MapId, NationId};

#[test]
fn the_same_seeds_give_the_same_games_on_any_number_of_threads() {
    let nations = [NationId::Kpa, NationId::Rok];
    let jobs: Vec<Job> = (0..4).map(|seed| Job { map: MapId::Dabu, nations, seed }).collect();
    let games = run(SHIPPED, &jobs, 180, 1);
    assert_eq!(games.len(), jobs.len());
    assert!(games.iter().all(|g| g.minutes == 180 && g.lost[0] > 0));
    assert!(games.windows(2).all(|w| w[0] != w[1]), "a seed changes the game");
    let again = run(SHIPPED, &jobs, 180, 3);
    assert_eq!(again, games);
    assert_eq!(verdicts(again.iter().map(Game::lead)), verdicts(games.iter().map(Game::lead)));
}

/// In a match of 100 credits: 130 for every attacker, 115 for the IJA and 100 for the others in defence.
#[test]
fn both_sides_buy_for_the_credits_that_the_data_gives_them() {
    assert_eq!(CREDITS, 100);
    for (defender, credits) in [(NationId::Ija, 115), (NationId::Rok, 100)] {
        let nations = [NationId::Pva, defender];
        let setup = Job { map: MapId::Baek, nations, seed: 5 }.setup(SHIPPED);
        let matchup = Matchup { map: MapId::Baek, nations, seed: 5, commanders: [Commander::Builtin; 2] };
        let picks = [(NationId::Pva, 130), (defender, credits)].map(|(n, c)| ai_pick(&SHIPPED.nations[n as usize], c));
        assert!(setup == matchup.deployed(SHIPPED, picks), "{defender:?}");
    }
}

#[test]
fn a_lead_of_one_point_is_a_draw() {
    assert_eq!(verdicts([7, 2, 1, 0, -1, -2, -7, -11]), Results { won: 2, drawn: 3, lost: 3 });
}
