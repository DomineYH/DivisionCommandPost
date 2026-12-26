//! The balance batch: every pair of nations on every map, built-in AI against built-in AI, with the data that the game
//! ships. `npm run balance` writes the generated parts of `docs/research/balance.md` and `docs/research/validation-run.md`.
//! With a number of games, as in `npm run balance -- 8`, it prints them instead: a quick look.

#[path = "balance/batch.rs"]
mod batch;

use batch::{CREDITS, Credits, Game, Job, Results, run, verdicts};
use rules_core::battle::{EndReason, Env};
use rules_core::coef::DUR_MIN;
use rules_core::data::{DataSet, SHIPPED};
use rules_core::deploy::ai_pick;
use rules_core::fx::round_div;
use rules_core::probe::attacker_credits;
use rules_core::save::RULE_VERSION;
use rules_core::types::{MapId, NationId, SIDES, Side};
use std::fmt::Write;
use std::thread::available_parallelism;

const GAMES: u32 = 200;
const NATIONS: [(NationId, &str); 4] =
    [(NationId::Rok, "국군"), (NationId::Kpa, "인민군"), (NationId::Pva, "인민지원군"), (NationId::Ija, "일본 육군")];
const MAPS: [(MapId, &str); 3] = [(MapId::Dabu, "다부동"), (MapId::Baek, "백마고지"), (MapId::Hoeng, "횡성")];
/// The attacks of `docs/research/validation-cases.md`, in its order.
const CASES: [(MapId, [NationId; 2]); 3] = [
    (MapId::Dabu, [NationId::Kpa, NationId::Rok]),
    (MapId::Hoeng, [NationId::Pva, NationId::Rok]),
    (MapId::Baek, [NationId::Pva, NationId::Rok]),
];
/// Out of balance: the attacker wins less than the first or more than the second, in percent.
const FAIR: [i64; 2] = [20, 80];
/// Credits tried on a pair out of balance: less for an attacker who wins too often, less for the defender of one who wins
/// too seldom.
const TRIALS: [[Credits; 2]; 2] = [
    [Credits { attacker: attacker_credits(88), ..CREDITS }, Credits { attacker: attacker_credits(77), ..CREDITS }],
    [Credits { defender: 80, ..CREDITS }, Credits { defender: 60, ..CREDITS }],
];
const TRIAL_GAMES: u32 = 200;
const MOMENTS: [i32; 5] = [180, 360, 720, 1440, DUR_MIN];

/// All games of one pair on one map.
struct Cell {
    map: MapId,
    nations: [NationId; 2],
    games: Vec<Game>,
}

fn main() {
    let asked = std::env::args().nth(1).map(|x| x.parse().expect("a number of games"));
    let games = asked.unwrap_or(GAMES);
    let cells = play_all(&pairs().map(|nations| (nations, CREDITS)).collect::<Vec<_>>(), games);

    let head = head(games);
    let balance = [
        ("head", head.clone()),
        ("nations", by_nation(&cells)),
        ("pairs", by_pair(&cells)),
        ("cells", by_cell(&cells)),
        ("uneven", uneven(&cells)),
        ("trials", trials(&cells, games.min(TRIAL_GAMES))),
        ("picks", purchases(SHIPPED)),
    ];
    let mut validation = vec![("head", head)];
    for (name, (map, nations)) in ["dabu", "hoeng", "baek"].into_iter().zip(CASES) {
        let cell = cells.iter().find(|c| (c.map, c.nations) == (map, nations)).expect("a pair of the batch");
        validation.push((name, case(SHIPPED, cell)));
    }
    let docs = [("balance.md", &balance[..]), ("validation-run.md", &validation[..])];
    for (file, parts) in docs {
        if asked.is_some() {
            parts.iter().for_each(|(name, text)| println!("## {file} {name}\n\n{text}"));
        } else {
            fill(file, parts);
        }
    }
}

fn pairs() -> impl Iterator<Item = [NationId; 2]> {
    NATIONS.into_iter().flat_map(|(attacker, _)| NATIONS.map(|(defender, _)| [attacker, defender]))
}

/// Every pair with its credits on every map. The cells are in the order of the maps, then of the pairs.
fn play_all(pairs: &[([NationId; 2], Credits)], games: u32) -> Vec<Cell> {
    let mut jobs = Vec::new();
    for (map, _) in MAPS {
        for &(nations, credits) in pairs {
            jobs.extend((0..games).map(|seed| Job { map, nations, credits, seed }));
        }
    }
    let threads = available_parallelism().map_or(1, |n| n.get());
    let mut played = run(SHIPPED, &jobs, DUR_MIN, threads).into_iter();
    let cell = |c: &[Job]| Cell { map: c[0].map, nations: c[0].nations, games: played.by_ref().take(c.len()).collect() };
    jobs.chunks(games as usize).map(cell).collect()
}

/// Replaces what is between the marks of each part.
fn fill(file: &str, parts: &[(&str, String)]) {
    let path = format!("{}/../../docs/research/{file}", env!("CARGO_MANIFEST_DIR"));
    let mut doc = std::fs::read_to_string(&path).expect("the document");
    for (name, text) in parts {
        let [begin, end] = ["begin", "end"].map(|x| format!("<!-- balance:{x} {name} -->\n"));
        let from = doc.find(&begin).unwrap_or_else(|| panic!("{file} has no {begin}")) + begin.len();
        let to = from + doc[from..].find(&end).unwrap_or_else(|| panic!("{file} has no {end}"));
        doc.replace_range(from..to, &format!("\n{text}\n"));
    }
    std::fs::write(&path, doc).expect("the document is written");
}

fn nation(id: NationId) -> &'static str {
    NATIONS[id as usize].1
}

fn map_name(id: MapId) -> &'static str {
    MAPS[id as usize].1
}

fn percent(part: i64, all: i64) -> i64 {
    round_div(part * 100, all)
}

fn tenths(sum: i64, n: i64) -> String {
    let x = round_div(sum * 10, n);
    format!("{}.{}", x / 10, x % 10)
}

fn mean(xs: impl Iterator<Item = i64>, n: usize) -> i64 {
    round_div(xs.sum(), n as i64)
}

fn median(mut xs: Vec<i32>) -> i32 {
    xs.sort();
    xs[(xs.len() - 1) / 2]
}

fn signed(x: i32) -> String {
    if x == 0 { "0".into() } else { format!("{x:+}") }
}

impl Results {
    fn games(self) -> i64 {
        self.won + self.drawn + self.lost
    }
    /// The same games as the other side counts them.
    fn of_the_foe(self) -> Results {
        Results { won: self.lost, lost: self.won, ..self }
    }
}

fn results<'a>(cells: impl Iterator<Item = &'a Cell>) -> Results {
    verdicts(cells.flat_map(|c| c.games.iter().map(Game::lead)))
}

/// The same in percent of the games.
fn shares(r: Results) -> Results {
    let share = |x| percent(x, r.games());
    Results { won: share(r.won), drawn: share(r.drawn), lost: share(r.lost) }
}

fn head(games: u32) -> String {
    let version: String = Env::new(SHIPPED, MapId::Dabu).data_hash.iter().map(|b| format!("{b:02x}")).collect();
    format!(
        "| 항목 | 값 |\n| --- | --- |\n| 데이터 판 | `{version}` |\n| 규칙 판 | `{RULE_VERSION}` |\n\
         | 판 수 | 조합과 전장마다 {games}판, 모두 {}판 |\n| 시드 | 0~{} |\n\
         | 크레딧 | 방어측 {}, 공격측 {} |\n| 길이 | {DUR_MIN}분(36시간) 또는 한쪽 전멸까지 |\n",
        games as usize * MAPS.len() * NATIONS.len() * NATIONS.len(),
        games - 1,
        CREDITS.defender,
        CREDITS.attacker,
    )
}

fn by_nation(cells: &[Cell]) -> String {
    let mut out = "| 진영 | 공격 승 / 무 / 패 | 공격 승률 | 방어 승 / 무 / 패 | 방어 승률 |\n\
                   | --- | --- | ---: | --- | ---: |\n"
        .to_string();
    for (id, name) in NATIONS {
        let attacking = results(cells.iter().filter(|c| c.nations[0] == id));
        let defending = results(cells.iter().filter(|c| c.nations[1] == id)).of_the_foe();
        let [a, d] = [attacking, defending].map(|r| shares(r).won);
        writeln!(out, "| {name} | {attacking} | {a}% | {defending} | {d}% |").unwrap();
    }
    let attacking = results(cells.iter());
    let defending = attacking.of_the_foe();
    let [a, d] = [attacking, defending].map(|r| shares(r).won);
    writeln!(out, "| 모두 | {attacking} | {a}% | {defending} | {d}% |").unwrap();
    out
}

fn by_pair(cells: &[Cell]) -> String {
    let mut out = format!("| 공격 \\ 방어 | {} |\n| --- |{}\n", NATIONS.map(|x| x.1).join(" | "), " ---: |".repeat(NATIONS.len()));
    for (attacker, name) in NATIONS {
        let own = |defender| cells.iter().filter(move |c| c.nations == [attacker, defender]);
        let share = |(defender, _)| format!("{}%", shares(results(own(defender))).won);
        writeln!(out, "| {name} | {} |", NATIONS.map(share).join(" | ")).unwrap();
    }
    out
}

fn by_cell(cells: &[Cell]) -> String {
    let mut out = "| 전장 | 공격 | 방어 | 승 / 무 / 패 | 승률 | 무승부율 | 패율 | 점수 차 중앙값 | 공격측 손실 | 방어측 손실 | 평균 길이(분) |\n\
                   | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n"
        .to_string();
    for c in cells {
        let (all, n) = (results([c].into_iter()), c.games.len());
        let Results { won, drawn, lost } = shares(all);
        let [a, b] = c.nations.map(nation);
        let lead = signed(median(c.games.iter().map(Game::lead).collect()));
        let [la, ld] = [0, 1].map(|k| mean(c.games.iter().map(|g| g.lost[k]), n));
        let minutes = mean(c.games.iter().map(|g| g.minutes as i64), n);
        let rates = format!("{all} | {won}% | {drawn}% | {lost}%");
        writeln!(out, "| {} | {a} | {b} | {rates} | {lead} | {la} | {ld} | {minutes} |", map_name(c.map)).unwrap();
    }
    out
}

fn is_uneven(r: Results) -> bool {
    r.won * 100 < FAIR[0] * r.games() || r.won * 100 > FAIR[1] * r.games()
}

/// The points that, given to the attacker at the end, bring wins and losses closest to each other.
fn handicap<'a>(cells: impl Iterator<Item = &'a Cell>) -> i32 {
    let leads: Vec<i32> = cells.flat_map(|c| c.games.iter().map(Game::lead)).collect();
    let gap = |h: i32| {
        let r = verdicts(leads.iter().map(|x| x + h));
        (r.won - r.lost).abs()
    };
    (-40..=40).min_by_key(|&h| (gap(h), h.abs())).unwrap()
}

/// The pairs out of balance over all maps, then the single maps where another pair is.
fn uneven(cells: &[Cell]) -> String {
    let mut out = "| 공격 | 방어 | 전장 합 승률 | 전장 합 덤 | 전장별 승률(덤) |\n\
                   | --- | --- | ---: | ---: | --- |\n"
        .to_string();
    let mut single = String::new();
    for nations in pairs() {
        let [a, d] = nations.map(nation);
        let own = || cells.iter().filter(|c| c.nations == nations);
        let show = |c: &Cell| {
            let won = shares(results([c].into_iter())).won;
            format!("{} {won}% ({})", map_name(c.map), signed(handicap([c].into_iter())))
        };
        let all = results(own());
        if is_uneven(all) {
            let maps: Vec<String> = own().map(show).collect();
            writeln!(out, "| {a} | {d} | {}% | {} | {} |", shares(all).won, signed(handicap(own())), maps.join(", ")).unwrap();
        } else {
            for c in own().filter(|c| is_uneven(results([*c].into_iter()))) {
                writeln!(single, "- {a} 공격, {d} 방어: {}", show(c)).unwrap();
            }
        }
    }
    format!("{out}\n전장 합은 기준 안이지만 한 전장에서 벗어난 조합:\n\n{}", if single.is_empty() { "- 없음\n" } else { &single })
}

/// The pairs out of balance, played again with other credits.
fn trials(cells: &[Cell], games: u32) -> String {
    let mut tried = Vec::new();
    for nations in pairs() {
        let all = results(cells.iter().filter(|c| c.nations == nations));
        if is_uneven(all) {
            let seldom = all.won < all.lost;
            tried.extend(TRIALS[seldom as usize].map(|credits| (nations, credits)));
        }
    }
    let played = play_all(&tried, games);
    let mut out = format!(
        "시드 0~{}, 전장마다 {games}판.\n\n| 공격 | 방어 | 지금 승률 | 공격측 크레딧 | 방어측 크레딧 | 승 / 무 / 패 | 승률 | 전장별 승률 |\n\
         | --- | --- | ---: | ---: | ---: | --- | ---: | --- |\n",
        games - 1,
    );
    for (i, (nations, Credits { attacker, defender })) in tried.iter().enumerate() {
        let own = || played.iter().skip(i).step_by(tried.len());
        let [a, d] = nations.map(nation);
        let now = shares(results(cells.iter().filter(|c| c.nations == *nations))).won;
        let all = results(own());
        let maps: Vec<String> =
            own().map(|c| format!("{} {}%", map_name(c.map), shares(results([c].into_iter())).won)).collect();
        let (won, maps) = (shares(all).won, maps.join(", "));
        writeln!(out, "| {a} | {d} | {now}% | {attacker} | {defender} | {all} | {won}% | {maps} |").unwrap();
    }
    out
}

fn purchases(data: &DataSet) -> String {
    let mut out = "| 진영 | 크레딧 | 쓴 크레딧 | 남은 크레딧 | 편제 전부의 값 | 산 것 |\n\
                   | --- | ---: | ---: | ---: | ---: | --- |\n"
        .to_string();
    for (id, name) in NATIONS {
        let n = &data.nations[id as usize];
        let all: i32 = n.items.iter().map(|it| it.cost * it.max as i32).sum();
        for credits in [CREDITS.defender, CREDITS.attacker] {
            let picks = ai_pick(n, credits);
            let bought: Vec<_> = n.items.iter().zip(picks).filter(|(_, k)| *k > 0).collect();
            let spent: i32 = bought.iter().map(|(it, k)| it.cost * *k as i32).sum();
            let list: Vec<String> = bought.iter().map(|(it, k)| format!("{} ×{k}", it.n)).collect();
            writeln!(out, "| {name} | {credits} | {spent} | {} | {all} | {} |", credits - spent, list.join(", ")).unwrap();
        }
    }
    out
}

fn case(data: &DataSet, c: &Cell) -> String {
    let n = c.games.len();
    let all = results([c].into_iter());
    let share = shares(all);
    let [a, b] = c.nations.map(nation);
    let ended = c.games.iter().filter(|g| g.end == Some(EndReason::Annihilation)).count();
    let mut out = format!(
        "{} · {a} 공격, {b} 방어: 공격측 승 {} ({}%), 무 {} ({}%), 패 {} ({}%). 전멸로 끝난 판 {ended}.\n\n",
        map_name(c.map),
        all.won,
        share.won,
        all.drawn,
        share.drawn,
        all.lost,
        share.lost,
    );

    out += "| 지난 시간 | 승 / 무 / 패 | 점수 차 중앙값 |\n| --- | --- | ---: |\n";
    for m in MOMENTS {
        let leads = || c.games.iter().map(|g| g.lead_at(m));
        writeln!(out, "| {}시간 | {} | {} |", m / 60, verdicts(leads()), signed(median(leads().collect()))).unwrap();
    }

    out += "\n| 목표 | 점수 | 끝에 공격측이 쥔 판 | 한 번이라도 빼앗은 판 | 처음 빼앗은 때(중앙값) | 판마다 주인이 바뀐 수(평균) |\n\
            | --- | ---: | ---: | ---: | --- | ---: |\n";
    let start = data.scenarios[c.map as usize].start;
    for (i, obj) in data.maps[c.map as usize].objs.iter().enumerate() {
        let holds = || c.games.iter().map(|g| &g.holds[i]);
        let held = holds().filter(|h| h.holder == Side::Attacker).count();
        let falls: Vec<i32> = holds().filter_map(|h| h.first_fall).collect();
        let (taken, changes) = (falls.len(), tenths(holds().map(|h| h.changes).sum(), n as i64));
        let when = if falls.is_empty() { "—".into() } else { clock(start, median(falls)) };
        let [held, taken] = [held, taken].map(|x| percent(x as i64, n as i64));
        writeln!(out, "| {} | {} | {held}% | {taken}% | {when} | {changes} |", obj.n, obj.vp).unwrap();
    }

    out += "\n| 쪽 | 투입 병력 | 평균 손실 | 손실률 | 손실의 범위 | 투입 부대 | 패주한 부대(평균) |\n\
            | --- | ---: | ---: | ---: | --- | ---: | ---: |\n";
    let setup = Job { map: c.map, nations: c.nations, credits: CREDITS, seed: 0 }.setup(data);
    for side in SIDES {
        let k = side as usize;
        let items = data.nations[c.nations[k] as usize].items;
        let men: Vec<i64> =
            setup.units.iter().filter(|u| u.side == side && u.idx.is_some()).map(|u| items[u.item as usize].men as i64).collect();
        let (all, units) = (men.iter().sum::<i64>(), men.len());
        let losses = || c.games.iter().map(|g| g.lost[k]);
        let lost = mean(losses(), n);
        let (least, most) = (losses().min().unwrap(), losses().max().unwrap());
        let routed = tenths(c.games.iter().map(|g| g.routed[k]).sum(), n as i64);
        let name = format!("{} {}", ["공격", "방어"][k], nation(c.nations[k]));
        writeln!(out, "| {name} | {all} | {lost} | {}% | {least}~{most} | {units} | {routed} |", percent(lost, all)).unwrap();
    }
    let [la, ld] = [0, 1].map(|k| c.games.iter().map(|g| g.lost[k]).sum::<i64>());
    writeln!(out, "\n공격측 손실은 방어측의 {}배다.", tenths(la, ld)).unwrap();
    out
}

/// A minute of the battle as the day and hour of the game, for a battle that starts at hour `start`.
fn clock(start: u8, minute: i32) -> String {
    let m = start as i32 * 60 + minute;
    format!("{}일째 {:02}:{:02}", m / 1440 + 1, m / 60 % 24, m % 60)
}
