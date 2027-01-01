//! The standings (PRD 11), against a real database: run through `scripts/with-postgres.sh`. The database is shared, so each test
//! has a season of its own.
#[path = "kit/site.rs"]
mod site;

use serde_json::{Value, json};
use site::pg::admin;
use site::{Site, any_name, new_id, past};
use uuid::Uuid;

const WIN: (i32, i32) = (3, 2);
const LOSS: (i32, i32) = (0, -2);

async fn named(site: &Site, name: &str) -> Uuid {
    let who = new_id();
    assert_eq!(site.ask(who, "PUT", "/api/me/name", json!({ "displayName": name })).await.0, 200);
    who
}

/// The rows of the board of the built-in AI in a season.
async fn board(site: &Site, season: &str) -> Value {
    let (status, _, all) = site.open(&format!("/api/leaderboard?board=vs_builtin&season={season}")).await;
    assert_eq!((status, &all["board"], &all["season"]), (200, &json!("vs_builtin"), &json!(season)), "{all}");
    all["rows"].clone()
}

#[tokio::test]
async fn points_then_wins_then_the_difference_and_ten_matches_at_least() {
    let (site, admin) = (Site::new().await, admin().await);
    let mark = any_name()[..6].to_owned();
    let name = |who: &str| format!("{who}-{mark}");
    // Each has won by 2 and lost by 2, five times or as written.
    let even = [WIN, LOSS, WIN, LOSS, WIN, LOSS, WIN, LOSS, WIN];
    for (who, games) in [
        ("e", [LOSS; 10].to_vec()),
        ("d", [vec![(3, 50); 4], vec![(1, 0); 3], vec![LOSS; 3]].concat()),
        ("c", [&even[..], &[(0, -2)]].concat()),
        ("b", [&[(0, -7), (0, -3), (0, 0), (0, 0), (0, 0)][..], &[WIN; 5]].concat()),
        ("a", [&even[..], &[(0, -1)]].concat()),
        ("nine", [(3, 9); 9].to_vec()),
    ] {
        past(&admin, named(&site, &name(who)).await, "2001-1", "rok", &games).await;
    }
    past(&admin, named(&site, &name("later")).await, "2001-2", "rok", &[WIN; 10]).await;
    let row = |rank: i32, who: &str, points: i32, [wins, draws, losses]: [i32; 3]| {
        json!({ "rank": rank, "displayName": name(who), "points": points, "wins": wins, "draws": draws, "losses": losses,
            "mainFaction": "rok", "ai": null })
    };
    let want = [row(1, "a", 15, [5, 0, 5]), row(2, "b", 15, [5, 0, 5]), row(2, "c", 15, [5, 0, 5]), row(4, "d", 15, [4, 3, 3]), row(5, "e", 0, [0, 0, 10])];
    assert_eq!(board(&site, "2001-1").await, json!(want));
    for other in ["pvp", "ai_league"] {
        let (status, _, all) = site.open(&format!("/api/leaderboard?board={other}&season=2001-1")).await;
        assert_eq!((status, all), (200, json!({ "board": other, "season": "2001-1", "rows": [] })));
    }
}

#[tokio::test]
async fn the_faction_is_the_one_played_most_and_a_withdrawn_user_stays_without_a_name() {
    let (site, admin) = (Site::new().await, admin().await);
    let (a, name) = (new_id(), any_name());
    assert_eq!(site.ask(a, "PUT", "/api/me/name", json!({ "displayName": name })).await.0, 200);
    past(&admin, a, "2001-3", "pva", &[WIN; 4]).await;
    past(&admin, a, "2001-3", "rok", &[LOSS; 6]).await;
    let before = board(&site, "2001-3").await;
    assert_eq!((&before[0]["displayName"], &before[0]["mainFaction"]), (&json!(name), &json!("rok")));
    assert_eq!(site.ask(a, "DELETE", "/api/me", Value::Null).await.0, 204);
    let mut after = before.clone();
    after[0]["displayName"] = "탈퇴한 사용자".into();
    assert_eq!(board(&site, "2001-3").await, after);
}

/// A hundred and five users, the best first: from the hundredth on, three are equal and two are behind them.
#[tokio::test]
async fn a_hundred_ranks_are_shown_and_equals_are_not_cut() {
    let (site, admin) = (Site::new().await, admin().await);
    let sql = "create temp table u as select gen_random_uuid() as id, n from generate_series(1, 105) n;
        insert into game.profiles (user_id, display_name, name_key) select id, left(id::text, 12), id::text from u;
        create temp table m as select gen_random_uuid() as id, u.id as who, case when n < 100 then 200 - n when n < 103 then 50 else 10 end as diff
            from u, generate_series(1, 10);
        insert into game.matches (id, kind, map_id, season, credits, attacker_user_id, seed, rule_version, data_version, phase, speed,
            end_reason, end_minute, end_hash, ended_at)
            select id, 'solo', 'dabu', 'summer', 100, who, 1, 'r', 'd', 'ended', 1, 'time', 2160, 'x', now() from m;
        insert into game.results (match_id, side, user_id, board, board_season, ended_at, verdict, points, end_reason, score, losses, faction, opponent_faction)
            select id, 'attacker', who, 'vs_builtin', '2001-4', now(), 'win', 3, 'time', jsonb_build_object(
                'mine', jsonb_build_object('objectives', diff, 'enemyLosses', 0, 'bonus', 0), 'enemy', '{\"objectives\":0,\"enemyLosses\":0,\"bonus\":0}'::jsonb),
                '{}', 'rok', 'kpa' from m";
    admin.batch_execute(sql).await.unwrap();
    let ranks: Vec<i64> = board(&site, "2001-4").await.as_array().unwrap().iter().map(|r| r["rank"].as_i64().unwrap()).collect();
    assert_eq!(ranks, (1..=100).chain([100, 100]).collect::<Vec<_>>());
}

#[tokio::test]
async fn the_board_is_of_this_quarter_in_korea_unless_asked_and_is_kept_for_a_minute() {
    let site = Site::new().await;
    let (status, cache, all) = site.open("/api/leaderboard?board=vs_builtin").await;
    let sql = "select extract(year from k) || '-' || extract(quarter from k) from (select now() at time zone 'Asia/Seoul') as x(k)";
    let now: String = admin().await.query_one(sql, &[]).await.unwrap().get(0);
    assert_eq!((status, cache.as_str(), &all["season"]), (200, "public, s-maxage=60", &json!(now)));
}

async fn record(site: &Site, who: Uuid) -> Value {
    let (status, r) = site.ask(who, "GET", "/api/me/record", Value::Null).await;
    assert_eq!(status, 200, "{r}");
    r
}

#[tokio::test]
async fn the_record_sums_this_season_and_lists_the_last_fifty_of_any() {
    let (site, admin) = (Site::new().await, admin().await);
    let season = site.open("/api/leaderboard?board=vs_builtin").await.2["season"].as_str().unwrap().to_owned();
    let none = json!({ "board": "vs_builtin", "season": season, "points": 0, "wins": 0, "draws": 0, "losses": 0, "rank": null });
    let who = named(&site, &any_name()).await;
    assert_eq!(record(&site, who).await, json!({ "boards": [none], "matches": [] }));

    past(&admin, who, "1995-1", "pva", &[LOSS; 45]).await;
    past(&admin, who, &season, "rok", &[WIN, (1, 0), LOSS, LOSS, LOSS, LOSS, LOSS, LOSS, LOSS]).await;
    let r = record(&site, who).await;
    let sum = json!({ "board": "vs_builtin", "season": season, "points": 4, "wins": 1, "draws": 1, "losses": 7, "rank": null });
    assert_eq!(r["boards"], json!([sum]));
    let matches = r["matches"].as_array().unwrap();
    let times: Vec<&str> = matches.iter().map(|m| m["endedAt"].as_str().unwrap()).collect();
    assert!(matches.len() == 50 && times.is_sorted_by(|a, b| a >= b), "{times:?}");
    let won = matches.iter().find(|m| m["verdict"] == "win").unwrap();
    assert_eq!(won, &json!({ "matchId": won["matchId"], "kind": "solo", "endedAt": won["endedAt"], "opponentName": "내장 AI",
        "mySide": "attacker", "myFaction": "rok", "opponentFaction": "kpa", "verdict": "win" }));
    // As the browser reads it, whatever the time zone of the connection.
    let at = won["endedAt"].as_str().unwrap();
    assert!(at.len() == 24 && at.ends_with('Z'), "{at}");
    let same = "select ended_at = $2::text::timestamptz from game.results where match_id::text = $1";
    assert!(admin.query_one(same, &[&won["matchId"].as_str().unwrap(), &at]).await.unwrap().get::<_, bool>(0));
}

#[tokio::test]
async fn a_match_between_two_has_a_board_and_a_name_until_the_other_withdraws() {
    let (site, admin) = (Site::new().await, admin().await);
    let (who, name) = (named(&site, &any_name()).await, any_name());
    let other = named(&site, &name).await;
    let sql = "with m as (insert into game.matches (kind, map_id, season, credits, attacker_user_id, defender_user_id, seed, rule_version,
            data_version, phase, speed, end_reason, end_minute, end_hash, ended_at)
        values ('ranked', 'dabu', 'summer', 100, $2, $1, 1, 'r', 'd', 'ended', 1, 'time', 2160, 'x', now()) returning id)
        insert into game.results (match_id, side, user_id, board, board_season, ended_at, verdict, points, end_reason, score, losses, faction,
            opponent_faction, opponent_user_id)
        select id, 'defender', $1, 'pvp', to_char(now() at time zone 'Asia/Seoul', 'YYYY-Q'), now(), 'win', 3, 'time',
            '{\"mine\":{},\"enemy\":{}}', '{}', 'rok', 'pva', $2 from m";
    admin.execute(sql, &[&who, &other]).await.unwrap();
    for shown in [name.as_str(), "탈퇴한 사용자"] {
        let r = record(&site, who).await;
        let boards: Vec<(&Value, &Value)> = r["boards"].as_array().unwrap().iter().map(|b| (&b["board"], &b["points"])).collect();
        assert_eq!(boards, [(&json!("pvp"), &json!(3)), (&json!("vs_builtin"), &json!(0))]);
        let m = &r["matches"][0];
        assert_eq!([&m["opponentName"], &m["kind"], &m["mySide"], &m["opponentFaction"]], [shown, "ranked", "defender", "pva"]);
        assert!([204, 401].contains(&site.ask(other, "DELETE", "/api/me", Value::Null).await.0));
    }
}
