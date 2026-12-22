//! The batch of `examples/balance.rs`: the same seeds give the same games on any number of threads.

#[path = "../examples/balance/batch.rs"]
mod batch;

use batch::{CREDITS, Game, Job, Results, run, verdicts};
use rules_core::data::SHIPPED;
use rules_core::probe::Matchup;
use rules_core::state::Commander;
use rules_core::types::{MapId, NationId};

#[test]
fn the_same_seeds_give_the_same_games_on_any_number_of_threads() {
    let nations = [NationId::Kpa, NationId::Rok];
    let jobs: Vec<Job> = (0..4).map(|seed| Job { map: MapId::Dabu, nations, credits: CREDITS, seed }).collect();
    let games = run(SHIPPED, &jobs, 180, 1);
    assert_eq!(games.len(), jobs.len());
    assert!(games.iter().all(|g| g.minutes == 180 && g.lost[0] > 0));
    assert!(games.windows(2).all(|w| w[0] != w[1]), "a seed changes the game");
    let again = run(SHIPPED, &jobs, 180, 3);
    assert_eq!(again, games);
    assert_eq!(verdicts(again.iter().map(Game::lead)), verdicts(games.iter().map(Game::lead)));
}

#[test]
fn with_the_usual_credits_the_setup_is_the_one_of_the_core() {
    let nations = [NationId::Pva, NationId::Rok];
    let setup = Job { map: MapId::Baek, nations, credits: CREDITS, seed: 5 }.setup(SHIPPED);
    let matchup = Matchup { map: MapId::Baek, nations, seed: 5, commanders: [Commander::Builtin; 2] };
    assert!(setup == matchup.auto(SHIPPED, CREDITS.defender));
}

#[test]
fn a_lead_of_one_point_is_a_draw() {
    assert_eq!(verdicts([7, 2, 1, 0, -1, -2, -7, -11]), Results { won: 2, drawn: 3, lost: 3 });
}
