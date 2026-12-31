//! A solo match over the router, against a real database: run through `scripts/with-postgres.sh`. The clock is the
//! database's and runs on; time passes in a test by moving the anchor of the match back.
#[path = "kit/site.rs"]
mod site;

use rules_core::data::SHIPPED;
use rules_json::live::Live;
use serde_json::{Value, json};
use site::pg::admin;
use site::{Site, any_name, code, futures, new_id};
use tokio_postgres::Client;
use uuid::Uuid;

/// Made by `fake/generate.test.ts` from the rules of the fake server.
const FAKE: &str = include_str!("fake/answers.json");
const HOUR: i64 = 3_600_000;
const SIDES: [&str; 2] = ["attacker", "defender"];

fn detail(status: u16, code: &str, detail: &str) -> (u16, Value) {
    (status, json!({ "code": code, "detail": detail }))
}

fn settings(map: &str, sides: &str) -> Value {
    json!({ "mapId": map, "season": "summer", "speed": 1, "credits": 100, "sides": sides })
}

/// A user with a name.
async fn player(site: &Site) -> Uuid {
    let who = new_id();
    assert_eq!(site.ask(who, "PUT", "/api/me/name", json!({ "displayName": any_name() })).await.0, 200);
    who
}

/// A match and the one who plays it.
struct Game {
    site: Site,
    admin: Client,
    who: Uuid,
    id: Uuid,
}

impl Game {
    async fn new(settings: Value) -> Game {
        let site = Site::new().await;
        let who = player(&site).await;
        let (status, made) = site.ask(who, "POST", "/api/matches", settings).await;
        assert_eq!((status, &made["resumed"]), (200, &json!(false)), "{made}");
        Game { site, admin: admin().await, who, id: made["matchId"].as_str().unwrap().parse().unwrap() }
    }

    /// In battle on Dabu as the attacker, who commands by `mode`, with a regiment and guns.
    async fn battle(mode: &str) -> Game {
        let g = Game::new(settings("dabu", "host_attacker")).await;
        g.done("loadout", army(mode)).await;
        g.done("deploy", json!({ "placements": [] })).await;
        g
    }

    async fn post(&self, what: &str, body: Value) -> (u16, Value) {
        self.site.ask(self.who, "POST", &format!("/api/matches/{}/{what}", self.id), body).await
    }

    async fn done(&self, what: &str, body: Value) {
        assert_eq!(self.post(what, body).await, (204, Value::Null), "{what}");
    }

    async fn sync(&self, body: Value) -> Value {
        let (status, r) = self.post("sync", body).await;
        assert_eq!(status, 200, "{r}");
        r
    }

    /// `ms` pass.
    async fn later(&self, ms: i64) {
        let sql = "update game.matches set anchor_at = anchor_at - $2::bigint * interval '1 ms',
            deploy_since = deploy_since - $2::bigint * interval '1 ms' where id = $1";
        self.admin.execute(sql, &[&self.id, &ms]).await.unwrap();
    }

    async fn set(&self, what: &str) {
        self.admin.execute(&format!("update game.matches set {what} where id = $1"), &[&self.id]).await.unwrap();
    }

    async fn row(&self) -> Value {
        self.admin.query_one("select to_jsonb(m) from game.matches m where id = $1", &[&self.id]).await.unwrap().get(0)
    }

    /// The rows of a table that belong to the match, in the order of `by`.
    async fn rows(&self, table: &str, by: &str) -> Vec<Value> {
        let sql = format!("select to_jsonb(x) from game.{table} x where match_id = $1 order by {by}");
        self.admin.query(&sql, &[&self.id]).await.unwrap().iter().map(|r| r.get(0)).collect()
    }
}

fn army(mode: &str) -> Value {
    let units = json!([{ "typeId": "rok-reg", "count": 2 }, { "typeId": "rok-m2", "count": 1 }, { "typeId": "rok-rec", "count": 1 }]);
    json!({ "faction": "rok", "units": units, "command": { "mode": mode } })
}

/// The JSON of `src/api/types.ts` without its numbers and names: which keys there are.
fn keys(v: &Value) -> Vec<&str> {
    let mut keys: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort();
    keys
}

fn total(score: &Value) -> i64 {
    ["objectives", "enemyLosses", "bonus"].iter().map(|k| score[k].as_i64().unwrap()).sum()
}

#[tokio::test]
async fn a_solo_match_from_loadout_to_result() {
    let g = Game::new(settings("dabu", "host_attacker")).await;
    let s = g.sync(Value::Null).await;
    assert_eq!((&s["phase"], &s["kind"], &s["mySide"], &s["mapId"]), (&json!("loadout"), &json!("solo"), &json!("attacker"), &json!("dabu")));
    assert_eq!(s["matchId"], json!(g.id.to_string()));
    assert_eq!(s["opponent"], json!({ "displayName": "내장 AI", "connected": true, "faction": null }));
    assert_eq!((&s["remainingMs"], &s["submitted"], &s["opponentSubmitted"]), (&Value::Null, &json!(false), &json!(true)));
    assert_eq!(s["credits"]["kpa"], json!(130));
    assert_eq!(keys(&s["credits"]), ["ija", "kpa", "pva", "rok"]);
    assert_eq!(s["acks"], json!([]));
    assert_eq!(g.post("deploy", json!({ "placements": [] })).await, code(409, "wrong_phase"));
    for bad in [json!({}), json!([]), Value::Null, json!({ "faction": "rok", "units": [], "command": { "mode": "x" } })] {
        assert_eq!(g.post("loadout", bad.clone()).await, code(400, "invalid_request"), "{bad}");
    }
    let mut external = army("external");
    external["command"] = json!({ "mode": "external", "provider": "google", "model": "m", "effort": "low", "intervalMin": 15, "callCap": 1, "tokenCap": 1 });
    assert_eq!(g.post("loadout", external).await, code(403, "external_ai_not_allowed"));
    let mut twice = army("manual");
    twice["as"] = "defender".into();
    assert_eq!(g.post("loadout", twice).await, code(403, "forbidden"));
    g.done("loadout", army("manual")).await;
    assert_eq!(g.post("loadout", army("manual")).await, code(409, "wrong_phase"));

    // The built-in AI defends and has had its turn already.
    let s = g.sync(json!({})).await;
    assert_eq!((&s["phase"], &s["turn"], &s["opponent"]["faction"]), (&json!("deploy"), &json!("attacker"), &json!("kpa")));
    assert!((290_000..=300_000).contains(&s["remainingMs"].as_i64().unwrap()), "{}", s["remainingMs"]);
    let units = s["myUnits"].as_array().unwrap();
    assert!(units.len() > 7 && units.iter().all(|u| u["hex"].is_null() && u.get("ammo").is_some() && u.get("ammo10").is_none()));
    let zone = s["zone"].as_array().unwrap();
    assert!(zone.iter().all(|h| (0..4).contains(&h["r"].as_i64().unwrap())));
    // Two battalions.
    let (one, two) = (&units[1]["id"], &units[2]["id"]);
    let put = |id: &Value, hex: &Value| json!({ "unitId": id, "hex": hex });
    let deploy = async |all: Value, draft: bool| g.post("deploy", json!({ "placements": all, "draft": draft })).await;
    let bad = |what| detail(400, "invalid_deploy", what);
    assert_eq!(deploy(json!([put(&json!("defender-1"), &zone[0])]), false).await, bad("unknown_unit"));
    assert_eq!(deploy(json!([put(one, &zone[0]), put(one, &zone[1])]), false).await, bad("unknown_unit"));
    assert_eq!(deploy(json!([put(one, &json!({ "q": 5, "r": 12 }))]), false).await, bad("out_of_zone"));
    assert_eq!(deploy(json!([put(one, &json!({ "q": 44, "r": 0 }))]), false).await, bad("out_of_zone"));
    assert_eq!(deploy(json!([put(one, &zone[0]), put(two, &zone[0])]), false).await, bad("occupied"));
    assert_eq!(deploy(json!([put(one, &json!({ "q": 1.5, "r": 0 }))]), false).await, code(400, "invalid_request"));
    assert_eq!(deploy(json!([put(one, &zone[3])]), true).await.0, 204);
    assert_eq!(deploy(json!([put(one, &zone[5]), put(two, &zone[6])]), true).await.0, 204);
    let s = g.sync(json!({})).await;
    let at = |s: &Value, id: &Value| s["myUnits"].as_array().unwrap().iter().find(|u| u["id"] == *id).unwrap()["hex"].clone();
    assert_eq!((s["phase"].as_str().unwrap(), at(&s, one), at(&s, two)), ("deploy", zone[5].clone(), zone[6].clone()));

    // The five minutes run out: the rest is placed, and the battle has begun at that moment, not now.
    g.later(302_000).await;
    let s = g.sync(json!({})).await;
    assert_eq!(s["phase"], "battle");
    assert!((2..60).contains(&s["gameTime"].as_i64().unwrap()), "{}", s["gameTime"]);
    assert_eq!(s["gameTime"].as_i64().unwrap() + s["remainingMin"].as_i64().unwrap(), 2160);
    assert_eq!((at(&s, one), at(&s, two)), (zone[5].clone(), zone[6].clone()));
    assert_eq!(keys(&s), ["acks", "command", "contacts", "cursor", "enemy", "events", "gameTime", "ghosts", "kind", "mapId", "mapWidth",
        "matchId", "mySide", "myUnits", "night", "objectives", "opponent", "pace", "pending", "phase", "remainingMin", "rev", "score",
        "sunsetAt", "visibleHexes", "weather"]);
    assert_eq!(s["enemy"], json!({ "asOf": s["gameTime"], "ageMs": 0, "refreshMs": 0 }));
    assert_eq!((&s["pending"], &s["pace"]), (&json!([]), &json!({ "speed": 1, "paused": false, "fixed": false })));
    assert_eq!(s["command"], json!({ "setup": { "mode": "manual" }, "usage": null }));

    // The 36 hours pass while nobody asks.
    g.later(36 * HOUR / 60).await;
    let begun = g.admin.query_one("select anchor_at from game.matches where id = $1 and anchor_milli = 0", &[&g.id]).await.unwrap();
    let begun: std::time::SystemTime = begun.get(0);
    let s = g.sync(json!({})).await;
    assert_eq!((&s["phase"], keys(&s)), (&json!("ended"), vec!["acks", "kind", "mapId", "matchId", "mySide", "opponent", "phase", "result", "rev"]));
    let r = &s["result"];
    assert_eq!((&r["endReason"], &r["voidReason"], &r["standing"]["board"]), (&json!("time"), &Value::Null, &json!("vs_builtin")));
    let diff = total(&r["score"]["mine"]) - total(&r["score"]["enemy"]);
    let won = r["verdict"].as_str().unwrap();
    assert_eq!((diff >= 2, diff <= -2), (won.ends_with("win"), won.ends_with("loss")), "{r}");
    let ended = g.admin.query_one("select ended_at from game.matches where id = $1", &[&g.id]).await.unwrap().get(0);
    assert_eq!(begun + std::time::Duration::from_secs(2160), ended);
    let results = g.rows("results", "side").await;
    assert_eq!((results.len(), &results[0]["user_id"], &results[0]["faction"], &results[0]["opponent_faction"]),
        (1, &json!(g.who.to_string()), &json!("rok"), &json!("kpa")));
    assert_eq!((&results[0]["rank_before"], &results[0]["opponent_user_id"]), (&Value::Null, &Value::Null));
    assert_eq!(g.rows("match_events", "seq").await, Vec::<Value>::new());
    assert_eq!(g.row().await["state"], Value::Null);
    // Another one can begin now.
    assert_eq!(g.site.ask(g.who, "POST", "/api/matches", settings("baek", "random")).await.1["resumed"], false);
}

#[tokio::test]
async fn loadouts_and_placements_are_those_of_the_fake_server() {
    let fake: Value = serde_json::from_str(FAKE).unwrap();
    let site = Site::new().await;
    let admin = admin().await;
    let make = async |map: &Value, side: &Value, credits: &Value| {
        let mut s = settings(map.as_str().unwrap(), &format!("host_{}", side.as_str().unwrap()));
        s["credits"] = credits.clone();
        let who = player(&site).await;
        let (status, made) = site.ask(who, "POST", "/api/matches", s).await;
        assert_eq!(status, 200);
        (who, format!("/api/matches/{}", made["matchId"].as_str().unwrap()))
    };
    let mut open: Option<(Value, Uuid, String)> = None;
    for x in fake["loadouts"].as_array().unwrap() {
        let kind = json!([x["side"], x["credits"]]);
        if open.as_ref().is_none_or(|o| o.0 != kind) {
            let (who, path) = make(&json!("dabu"), &x["side"], &x["credits"]).await;
            open = Some((kind, who, path));
        }
        let (_, who, path) = open.as_ref().unwrap();
        let body = json!({ "faction": x["faction"], "units": x["units"], "command": { "mode": "manual" } });
        let got = site.ask(*who, "POST", &format!("{path}/loadout"), body).await;
        let want = if x["answer"].is_null() { 204 } else { 400 };
        assert_eq!(got, (want, x["answer"].clone()), "{x}");
        if want == 204 {
            open = None;
        }
    }
    for x in fake["deployments"].as_array().unwrap() {
        let (who, path) = make(&x["map"], &x["side"], &json!(100)).await;
        let body = json!({ "faction": x["faction"], "units": x["units"], "command": { "mode": "manual" } });
        assert_eq!(site.ask(who, "POST", &format!("{path}/loadout"), body).await.0, 204);
        assert_eq!(site.ask(who, "POST", &format!("{path}/deploy"), json!({ "placements": x["placements"] })).await.0, 204);
        let id: Uuid = path.rsplit('/').next().unwrap().parse().unwrap();
        let setup: Value = admin.query_one("select setup from game.matches where id = $1", &[&id]).await.unwrap().get(0);
        let ai = SIDES[(x["side"] == "attacker") as usize];
        assert_eq!(setup["sides"][ai]["loadout"], x["aiLoadout"]);
        for side in SIDES {
            assert_eq!(setup["sides"][side]["deployment"], x["deployment"][side], "{side} of {} as {}", x["map"], x["side"]);
        }
    }
}

#[tokio::test]
async fn one_unfinished_solo_for_each_user() {
    let site = Site::new().await;
    let stranger = new_id();
    assert_eq!(site.ask(stranger, "POST", "/api/matches", settings("dabu", "random")).await, code(403, "forbidden"));
    let who = player(&site).await;
    for (key, bad) in [
        ("mapId", json!("moon")), ("season", json!("monsoon")), ("speed", json!(3)), ("credits", json!(90)), ("credits", json!("100")),
        ("sides", json!("both")), ("sides", Value::Null),
    ] {
        let mut s = settings("dabu", "random");
        s[key] = bad;
        assert_eq!(site.ask(who, "POST", "/api/matches", s).await, code(400, "invalid_request"), "{key}");
    }
    let made = futures((0..4).map(|_| site.ask(who, "POST", "/api/matches", settings("dabu", "random")))).await;
    let new = made.iter().filter(|r| r.1["resumed"] == false).count();
    assert!(made.iter().all(|r| r.0 == 200 && r.1["matchId"] == made[0].1["matchId"]) && new == 1, "{made:?}");
    // The settings of the second are not looked at: it goes on with the first.
    let again = site.ask(who, "POST", "/api/matches", settings("baek", "host_defender")).await.1;
    assert_eq!(again, json!({ "matchId": made[0].1["matchId"], "resumed": true }));
    // One that is over by now is ended, not gone on with.
    let g = Game::battle("builtin").await;
    g.later(36 * HOUR / 60).await;
    let (status, next) = g.site.ask(g.who, "POST", "/api/matches", settings("dabu", "random")).await;
    assert_eq!((status, &next["resumed"], g.row().await["end_reason"].as_str()), (200, &json!(false), Some("time")));
    // Nobody else gets to it.
    let path = format!("/api/matches/{}/sync", g.id);
    for path in [path.as_str(), "/api/matches/none/sync", &format!("/api/matches/{}/sync", Uuid::nil())] {
        assert_eq!(site.ask(who, "POST", path, json!({})).await, code(404, "match_not_found"), "{path}");
    }
}

#[tokio::test]
async fn both_sides_and_every_map_can_be_played() {
    for (map, side) in [("dabu", "defender"), ("baek", "attacker"), ("hoeng", "defender")] {
        let g = Game::new(settings(map, &format!("host_{side}"))).await;
        g.done("loadout", army("builtin")).await;
        assert_eq!(g.sync(json!({})).await["turn"], side);
        g.done("deploy", json!({ "placements": [] })).await;
        g.later(10_000).await;
        let s = g.sync(json!({})).await;
        assert_eq!((&s["phase"], &s["mySide"], &s["mapId"]), (&json!("battle"), &json!(side), &json!(map)));
        assert!(s["gameTime"].as_i64().unwrap() >= 10);
    }
}

#[tokio::test]
async fn time_goes_on_without_anyone_and_stops_when_paused() {
    let g = Game::battle("builtin").await;
    let first = g.sync(json!({})).await;
    g.later(300_000).await;
    let s = g.sync(json!({})).await;
    let minute = s["gameTime"].as_i64().unwrap();
    assert!(minute >= 300 && s["rev"].as_i64() > first["rev"].as_i64(), "{minute}");
    let row = g.row().await;
    assert_eq!((&row["minute"], &row["rev"]), (&json!(minute), &s["rev"]));
    // Stopped, nothing moves and nothing is written, however often it is asked.
    g.set(&format!("paused = true, anchor_milli = {}", minute * 1000 + 999)).await;
    let before = g.row().await;
    g.later(HOUR).await;
    for _ in 0..3 {
        let again = g.sync(json!({})).await;
        assert_eq!((&again["gameTime"], &again["rev"]), (&s["gameTime"], &s["rev"]));
        assert_eq!((&again["myUnits"], &again["contacts"]), (&s["myUnits"], &s["contacts"]));
    }
    let mut after = g.row().await;
    after["anchor_at"] = before["anchor_at"].clone();
    assert_eq!(after, before);
    // On again at twice the speed, with the fraction of the minute that was left.
    g.set("paused = false, speed = 2, anchor_at = clock_timestamp()").await;
    assert_eq!(g.sync(json!({})).await["gameTime"], minute + 1);
    // A clock that is behind what is saved takes nothing back.
    g.later(-HOUR).await;
    assert_eq!(g.sync(json!({})).await["gameTime"], minute + 1);
}

#[tokio::test]
async fn events_come_once_after_the_cursor_and_the_ai_is_told_none() {
    let g = Game::battle("builtin").await;
    g.later(900_000).await;
    let all = g.sync(json!({})).await;
    let events = all["events"].as_array().unwrap();
    assert!(events.len() > 3, "{}", all["events"]);
    let numbers: Vec<_> = events.iter().map(|e| e["seq"].as_u64().unwrap() as usize).collect();
    assert_eq!(numbers, (1..=events.len()).collect::<Vec<_>>());
    assert_eq!(all["cursor"], events.len().to_string());
    g.set("paused = true").await;
    let since = async |n: Value| g.sync(json!({ "since": n })).await["events"].clone();
    assert_eq!(since(json!("0")).await, all["events"]);
    assert_eq!(since(json!("2")).await, json!(events[2..]));
    assert_eq!(since(all["cursor"].clone()).await, json!([]));
    assert_eq!(since(json!("2147483647")).await, json!([]));
    for bad in [json!(2), json!("-1"), json!("+1"), json!(""), json!("x"), json!("99999999999")] {
        assert_eq!(g.post("sync", json!({ "since": bad })).await, code(400, "invalid_request"), "{bad}");
    }
    assert!(g.rows("match_events", "seq").await.iter().all(|e| e["side"] == "attacker"));
}

#[tokio::test]
async fn another_version_voids_the_match() {
    let early = Game::new(settings("dabu", "host_attacker")).await;
    // A match without units yet has no version and goes on.
    assert_eq!(early.sync(json!({})).await["phase"], "loadout");
    assert_eq!(early.row().await["rule_version"], Value::Null);
    let deploy = Game::new(settings("dabu", "host_attacker")).await;
    deploy.done("loadout", army("manual")).await;
    let battle = Game::battle("builtin").await;
    battle.later(60_000).await;
    battle.sync(json!({})).await;
    for (g, other) in [(&deploy, "data_version = 'x'"), (&battle, "rule_version = 'core-0', state = '\\x00'")] {
        g.set(other).await;
        g.later(HOUR).await;
        let minute = g.row().await["minute"].clone();
        for _ in 0..2 {
            let s = g.sync(json!({})).await;
            let r = &s["result"];
            assert_eq!((&s["phase"], &r["endReason"], &r["voidReason"]), (&json!("ended"), &json!("void"), &json!("version")));
            assert_eq!((&r["standing"], total(&r["score"]["mine"])), (&Value::Null, 0));
        }
        let row = g.row().await;
        assert_eq!((&row["end_hash"], &row["minute"]), (&Value::Null, &minute));
        assert_eq!(g.rows("results", "side").await, Vec::<Value>::new());
        let late = "select extract(epoch from clock_timestamp() - ended_at) < 60 from game.matches where id = $1";
        assert!(g.admin.query_one(late, &[&g.id]).await.unwrap().get::<_, bool>(0));
    }
}

#[tokio::test]
async fn without_its_state_a_battle_goes_on_the_same() {
    let g = Game::battle("builtin").await;
    g.later(400_000).await;
    g.sync(json!({})).await;
    g.set("paused = true").await;
    let want = g.sync(json!({})).await;
    for lost in ["null", "'\\x00'", "'\\x789c'"] {
        g.set(&format!("state = {lost}")).await;
        assert_eq!(g.sync(json!({})).await["myUnits"], want["myUnits"], "{lost}");
    }
    // Neither the state nor the record can be read: that is our failure, and nothing is lost by it.
    g.set("state = null, setup = '{}'").await;
    let before = g.row().await;
    assert_eq!(g.post("sync", json!({})).await, code(503, "unavailable"));
    assert_eq!(g.row().await, before);
}

/// The record of the database as a replay, without its end.
async fn record(g: &Game) -> Value {
    let row = g.row().await;
    let inputs: Vec<Value> = g.rows("match_inputs", "seq").await.into_iter().map(|x| {
        let mut input = x["input"].clone();
        (input["at"], input["order"]) = (x["at"].clone(), x["seq"].clone());
        input
    }).collect();
    let mut r = row["setup"].clone();
    for (key, column) in [("mapId", "map_id"), ("seed", "seed"), ("ruleVersion", "rule_version"), ("dataVersion", "data_version")] {
        r[key] = row[column].clone();
    }
    r["inputs"] = inputs.into();
    r
}

/// The hash of the record played to the minute at which the match ended.
async fn played(g: &Game) -> String {
    let minute = g.row().await["end_minute"].as_i64().unwrap() as i32;
    rules_replay::battle(SHIPPED, &record(g).await, minute).unwrap().hash()
}

#[tokio::test]
async fn the_record_plays_to_the_end_hash() {
    let g = Game::battle("builtin").await;
    for _ in 0..6 {
        g.later(430_000).await;
        g.sync(json!({})).await;
    }
    let row = g.row().await;
    assert_eq!((&row["phase"], &row["end_minute"]), (&json!("ended"), &json!(2160)));
    assert_eq!(row["end_hash"], played(&g).await);
    // Kept in memory all the way it is the same battle.
    let mut live = Live::new(&record(&g).await.to_string()).unwrap();
    while live.ended().is_empty() {
        live.step();
        for side in SIDES {
            live.refresh(side, "[]").unwrap();
        }
    }
    assert_eq!(row["end_hash"], live.hash());
}
