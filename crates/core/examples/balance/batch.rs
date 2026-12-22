//! Many battles between two built-in AIs, and what is counted over them. A game depends on its job alone, so the results
//! are the same for any number of threads.

use rules_core::battle::{Battle, EndReason, Event, Setup};
use rules_core::data::DataSet;
use rules_core::probe::{Matchup, attacker_credits};
use rules_core::state::Commander;
use rules_core::types::{MapId, NationId, SIDES, Side};
use std::fmt;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

/// What each side has to spend. The attacker's 1.3 times are already in it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Credits {
    pub attacker: i32,
    pub defender: i32,
}

/// The game as it is: what the automatic matching of the app gives the defender (`src/api/fake/rooms.ts`), and what the
/// attacker gets for that.
pub const CREDITS: Credits = Credits { attacker: attacker_credits(100), defender: 100 };

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Job {
    pub map: MapId,
    /// Attacker, defender.
    pub nations: [NationId; 2],
    pub credits: Credits,
    pub seed: u32,
}

impl Job {
    pub fn setup(&self, data: &DataSet) -> Setup {
        let Job { map, nations, credits, seed } = *self;
        Matchup { map, nations, seed, commanders: [Commander::Builtin; 2] }.bought(data, [credits.attacker, credits.defender])
    }
}

/// One objective over one game.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Hold {
    pub holder: Side,
    pub first_fall: Option<i32>,
    pub changes: i64,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Game {
    pub minutes: i32,
    pub end: Option<EndReason>,
    /// The attacker's score less the defender's, after every minute from 0.
    pub leads: Vec<i32>,
    /// Attacker, defender.
    pub lost: [i64; 2],
    pub routed: [i64; 2],
    pub holds: Vec<Hold>,
}

impl Game {
    /// The lead at `minute`, or at the end of a battle that was over by then.
    pub fn lead_at(&self, minute: i32) -> i32 {
        self.leads[minute.min(self.minutes) as usize]
    }
    pub fn lead(&self) -> i32 {
        self.lead_at(self.minutes)
    }
}

/// Plays until the rules end the battle, or for `limit` minutes.
pub fn play(data: &'static DataSet, job: Job, limit: i32) -> Game {
    let setup = job.setup(data);
    let mut b = Battle::new(data, &setup).expect("a legal setup");
    let lead = |b: &Battle| b.score()[0] - b.score()[1];
    let mut leads = vec![lead(&b)];
    let mut holds: Vec<Hold> =
        b.state().obj_owner.iter().map(|&holder| Hold { holder, first_fall: None, changes: 0 }).collect();
    while b.ended().is_none() && b.minute() < limit {
        b.step();
        leads.push(lead(&b));
        for e in b.take_events() {
            if let Event::Capture { obj, side } = e {
                let hold = &mut holds[obj as usize];
                hold.holder = side;
                hold.changes += 1;
                hold.first_fall.get_or_insert(b.minute());
            }
        }
    }
    let units = || setup.units.iter().zip(&b.state().units);
    let routed = |side| units().filter(|(before, now)| before.side == side && before.idx.is_some() && !now.alive).count();
    Game {
        minutes: b.minute(),
        end: b.ended(),
        leads,
        lost: b.tally().map(|x| x.strength_lost as i64),
        routed: SIDES.map(|side| routed(side) as i64),
        holds,
    }
}

/// The games in the order of `jobs`.
pub fn run(data: &'static DataSet, jobs: &[Job], limit: i32, threads: usize) -> Vec<Game> {
    let next = AtomicUsize::new(0);
    let work = || {
        let mut done = Vec::new();
        loop {
            let i = next.fetch_add(1, Ordering::Relaxed);
            let Some(&job) = jobs.get(i) else { return done };
            done.push((i, play(data, job, limit)));
        }
    };
    let mut games: Vec<Option<Game>> = vec![None; jobs.len()];
    thread::scope(|s| {
        let workers: Vec<_> = (0..threads).map(|_| s.spawn(work)).collect();
        for (i, game) in workers.into_iter().flat_map(|w| w.join().expect("no battle panics")) {
            games[i] = Some(game);
        }
    });
    games.into_iter().map(|g| g.expect("every job is played")).collect()
}

/// How many games one side won, drew and lost.
#[derive(Clone, Copy, PartialEq, Eq, Default, Debug)]
pub struct Results {
    pub won: i64,
    pub drawn: i64,
    pub lost: i64,
}

impl fmt::Display for Results {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{} / {} / {}", self.won, self.drawn, self.lost)
    }
}

/// The attacker's results, by the rule of `matchResult` in `src/api/fake/fog.ts` (PRD 4): a lead of up to one point is a
/// draw.
pub fn verdicts(leads: impl IntoIterator<Item = i32>) -> Results {
    let mut out = Results::default();
    for lead in leads {
        *(if lead >= 2 { &mut out.won } else if lead > -2 { &mut out.drawn } else { &mut out.lost }) += 1;
    }
    out
}
