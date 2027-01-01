//! A solo match over the router, against a real database: run through `scripts/with-postgres.sh`. The clock is the
//! database's and runs on; time passes in a test by moving the anchor of the match back.
#[path = "kit/site.rs"]
mod site;

use rules_core::data::SHIPPED;
use rules_json::live::Live;
use serde_json::{Value, json};
use site::pg::admin;
use site::{Site, any_name, code, futures, new_id, past};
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

    /// `MyRecord`.
    async fn standing(&self) -> Value {
        let (status, r) = self.site.ask(self.who, "GET", "/api/me/record", Value::Null).await;
        assert_eq!(status, 200, "{r}");
        r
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
    // On again: a thousandth of a minute was left to the next one.
    g.set("paused = false, speed = 2, anchor_at = clock_timestamp() - interval '1 ms'").await;
    let on = g.sync(json!({})).await["gameTime"].clone();
    assert!(on.as_i64().unwrap() > minute, "{on}");
    // A clock that is behind what is saved takes nothing back.
    g.later(-HOUR).await;
    assert_eq!(g.sync(json!({})).await["gameTime"], on);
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

impl Game {
    async fn replay(&self) -> (u16, Value) {
        self.site.ask(self.who, "GET", &format!("/api/matches/{}/replay", self.id), Value::Null).await
    }

    /// A copy of the match, which has ended, with other values in some columns. An ended row takes no update.
    async fn copy(&self, other: Value) -> Uuid {
        let id = new_id();
        let mut other = other;
        other["id"] = id.to_string().into();
        let sql = "insert into game.matches select (jsonb_populate_record(m, $2)).* from game.matches m where id = $1";
        self.admin.execute(sql, &[&self.id, &other]).await.unwrap();
        id
    }
}

#[tokio::test]
async fn the_replay_of_an_ended_battle_plays_to_its_hash() {
    let (g, s) = Game::contact().await;
    let attack = json!({ "type": "attack", "target": s["contacts"][0]["contactId"] });
    let all: Vec<Value> = units(&s, "inf").iter().enumerate().map(|(k, u)| order(&format!("a{k}"), id(u), attack.clone())).collect();
    assert!(g.orders(&all).await.iter().any(|a| a["accepted"] == true));
    assert_eq!(g.control("go", json!({ "kind": "pace", "paused": false })).await, (200, yes("go")));
    // The time is up and nobody has asked since: the replay is there at once.
    g.later(HOUR).await;
    let (status, r) = g.replay().await;
    assert_eq!(status, 200, "{r}");
    assert_eq!(keys(&r), ["commanders", "commands", "dataVersion", "duration", "end", "endHash", "inputs", "mapId", "matchId", "ruleVersion",
        "season", "seed", "sides"]);
    let played = rules_replay::parse(SHIPPED, &r.to_string()).unwrap();
    assert_eq!((played.duration, played.end_reason), (2160, "time"));
    assert_eq!(rules_replay::battle(SHIPPED, &r, played.duration).unwrap().hash(), played.end_hash);
    let row = g.row().await;
    assert_eq!((&r["endHash"], &r["matchId"], &r["season"], &r["end"]), (&row["end_hash"], &row["id"], &json!("summer"), &json!({ "reason": "time", "by": null })));
    assert_eq!(r["inputs"], record(&g).await["inputs"]);
    let me = g.site.ask(g.who, "GET", "/api/me", Value::Null).await.1;
    assert_eq!((&r["sides"]["attacker"]["displayName"], &r["sides"]["defender"]["displayName"]), (&me["displayName"], &json!("내장 AI")));
    let commands: Vec<Value> = g.rows("match_orders", "seq").await.into_iter().map(|o| {
        json!({ "at": o["at"], "order": o["seq"], "side": o["side"], "unitId": o["unit_id"], "issuer": o["issuer"], "command": o["command"] })
    }).collect();
    assert!(commands.iter().any(|c| c["issuer"] == "human") && commands.iter().any(|c| c["side"] == "defender"));
    assert_eq!(r["commands"], json!(commands));
}

#[tokio::test]
async fn a_replay_is_for_the_players_of_a_battle_that_is_over() {
    let g = Game::new(settings("dabu", "host_attacker")).await;
    let not_yet = code(409, "replay_not_ready");
    assert_eq!(g.replay().await, not_yet);
    g.done("loadout", army("manual")).await;
    assert_eq!(g.replay().await, not_yet);
    g.done("deploy", json!({ "placements": [] })).await;
    g.later(60_000).await;
    assert_eq!(g.replay().await, not_yet);
    // The refusal kept what the time had brought.
    assert!(g.row().await["minute"].as_i64().unwrap() >= 60);
    let stranger = player(&g.site).await;
    let ask = async |who: Uuid, id: &str| g.site.ask(who, "GET", &format!("/api/matches/{id}/replay"), Value::Null).await;
    assert_eq!(ask(stranger, &g.id.to_string()).await, code(404, "match_not_found"));
    g.done("resign", Value::Null).await;
    assert_eq!(g.replay().await.1["end"], json!({ "reason": "resign", "by": "attacker" }));
    for id in [g.id.to_string(), Uuid::nil().to_string(), "none".into()] {
        assert_eq!(ask(stranger, &id).await, code(404, "match_not_found"), "{id}");
    }

    // Of other rules it is given as well: whether it can be played is for the browser to say.
    let old = g.copy(json!({ "rule_version": "core-0", "data_version": "x" })).await;
    let (status, r) = ask(g.who, &old.to_string()).await;
    assert_eq!((status, &r["ruleVersion"], &r["dataVersion"]), (200, &json!("core-0"), &json!("x")));
    // The other player has withdrawn since.
    let (other, name) = (new_id(), any_name());
    assert_eq!(g.site.ask(other, "PUT", "/api/me/name", json!({ "displayName": name })).await.0, 200);
    let two = g.copy(json!({ "kind": "ranked", "defender_user_id": other.to_string() })).await.to_string();
    assert_eq!(ask(g.who, &two).await.1["sides"]["defender"]["displayName"], json!(name));
    assert_eq!(ask(other, &two).await.0, 200);
    assert_eq!(g.site.ask(other, "DELETE", "/api/me", Value::Null).await.0, 204);
    let (status, r) = ask(g.who, &two).await;
    assert_eq!((status, &r["sides"]["defender"]["displayName"]), (200, &json!("탈퇴한 사용자")));
}

#[tokio::test]
async fn a_void_match_has_no_replay() {
    let left = Game::new(settings("dabu", "host_attacker")).await;
    left.done("resign", json!({ "during": "loadout" })).await;
    let old = Game::battle("builtin").await;
    old.set("rule_version = 'core-0'").await;
    for g in [&left, &old] {
        for _ in 0..2 {
            assert_eq!(g.replay().await, code(409, "match_ended"));
        }
        assert_eq!(g.row().await["end_reason"], "void");
    }
}

/// As many commands as a match takes, of the kind that is the longest in the record. They are copied in the database, as sending
/// them would take half a minute.
#[tokio::test]
async fn the_replay_of_a_full_match_fits_into_one_answer() {
    let (g, s) = Game::contact().await;
    let attack = json!({ "type": "attack", "target": s["contacts"][0]["contactId"] });
    let all: Vec<Value> = units(&s, "inf").iter().enumerate().map(|(k, u)| order(&format!("a{k}"), id(u), attack.clone())).collect();
    assert!(g.orders(&all).await.iter().any(|a| a["accepted"] == true));
    for (table, which) in [("match_inputs", "input->'command'->>'type' = 'attack'"), ("match_orders", "issuer = 'human'")] {
        let sql = format!("insert into game.{table} select (jsonb_populate_record(null::game.{table}, x || jsonb_build_object('seq', 100000 + n))).*
            from (select to_jsonb(t) as x from game.{table} t where match_id = $1 and {which} limit 1) as one, generate_series(1, 10000) as n");
        assert_eq!(g.admin.execute(&sql, &[&g.id]).await.unwrap(), 10_000);
    }
    g.done("resign", Value::Null).await;
    let (status, r) = g.replay().await;
    let size = r.to_string().len();
    assert!(status == 200 && r["inputs"].as_array().unwrap().len() > 10_000 && r["commands"].as_array().unwrap().len() > 10_000);
    // What a Vercel function may answer.
    assert!((2_000_000..4_500_000).contains(&size), "{size}");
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

    // With a hand in it: attacks that are aimed anew, units taken and given back, another pace, another way to command.
    let (g, s) = Game::contact().await;
    let attack = json!({ "type": "attack", "target": s["contacts"][0]["contactId"] });
    let all: Vec<Value> = units(&s, "inf").iter().enumerate().map(|(k, u)| order(&format!("a{k}"), id(u), attack.clone())).collect();
    assert!(g.orders(&all).await.iter().any(|a| a["accepted"] == true));
    let mine = json!({ "kind": "manual", "unitIds": ["attacker-1", "attacker-8"], "manual": true });
    for (name, what) in [("m", mine), ("s", json!({ "kind": "setup", "setup": { "mode": "manual" } })), ("p", json!({ "kind": "pace", "speed": 5, "paused": false }))] {
        assert_eq!(g.control(name, what).await, (200, yes(name)));
    }
    for _ in 0..4 {
        g.later(6_000).await;
        g.sync(json!({})).await;
    }
    assert!(g.rows("match_inputs", "seq").await.iter().any(|x| x["input"]["kind"] == "aim"));
    g.later(HOUR).await;
    g.sync(json!({})).await;
    let row = g.row().await;
    assert_eq!((&row["end_minute"], &row["end_hash"]), (&json!(2160), &json!(played(&g).await)));
}

fn order(id: &str, unit: &str, what: Value) -> Value {
    let mut order = what;
    (order["id"], order["unitId"]) = (id.into(), unit.into());
    order
}

fn stop(id: &str, unit: &str) -> Value {
    order(id, unit, json!({ "type": "stop" }))
}

fn yes(id: &str) -> Value {
    json!({ "id": id, "accepted": true, "appliesInMs": 0 })
}

fn no(id: &str, reason: &str) -> Value {
    json!({ "id": id, "accepted": false, "reason": reason })
}

impl Game {
    /// The answers to some orders in one request.
    async fn orders(&self, all: &[Value]) -> Vec<Value> {
        self.sync(json!({ "commands": all })).await["acks"].as_array().unwrap().clone()
    }

    async fn control(&self, id: &str, what: Value) -> (u16, Value) {
        let mut body = what;
        body["id"] = id.into();
        self.post("control", body).await
    }

    async fn pause(&self, id: &str) {
        assert_eq!(self.control(id, json!({ "kind": "pace", "paused": true })).await, (200, yes(id)));
    }

    /// Numbers of the match: commands counted, receipts, orders of the player, inputs.
    async fn counts(&self) -> [i64; 4] {
        let sql = "select command_count::bigint, (select count(*) from game.command_receipts where match_id = $1),
            (select count(*) from game.match_orders where match_id = $1 and issuer = 'human'),
            (select count(*) from game.match_inputs where match_id = $1) from game.matches where id = $1";
        let row = self.admin.query_one(sql, &[&self.id]).await.unwrap();
        [0, 1, 2, 3].map(|i| row.get(i))
    }

    /// The battle that is saved.
    async fn truth(&self) -> rules_core::battle::Battle {
        let row = self.admin.query_one("select state, map_id from game.matches where id = $1", &[&self.id]).await.unwrap();
        let state = miniz_oxide::inflate::decompress_to_vec(row.get(0)).unwrap();
        let map = rules_replay::MAPS.iter().find(|m| m.0 == row.get::<_, &str>(1)).unwrap().1;
        rules_core::battle::Battle::restore(SHIPPED, map, &state).unwrap()
    }

    /// In a battle that the AI commands, stopped at a moment at which it sees an enemy.
    async fn contact() -> (Game, Value) {
        let g = Game::battle("builtin").await;
        for k in 0..30 {
            g.later(60_000).await;
            let s = g.sync(json!({})).await;
            if !s["contacts"].as_array().unwrap().is_empty() {
                g.pause(&format!("stop-{k}")).await;
                let s = g.sync(json!({})).await;
                if !s["contacts"].as_array().unwrap().is_empty() {
                    return (g, s);
                }
                assert_eq!(g.control(&format!("go-{k}"), json!({ "kind": "pace", "paused": false })).await.0, 200);
            }
        }
        panic!("no contact in 30 hours");
    }
}

fn units<'a>(s: &'a Value, branch: &str) -> Vec<&'a Value> {
    s["myUnits"].as_array().unwrap().iter().filter(|u| u["branch"] == branch && u["status"] == "ok").collect()
}

fn id(unit: &Value) -> &str {
    unit["id"].as_str().unwrap()
}

fn unit<'a>(s: &'a Value, id: &str) -> &'a Value {
    s["myUnits"].as_array().unwrap().iter().find(|u| u["id"] == id).unwrap()
}

#[tokio::test]
async fn orders_and_ways_to_command_take_effect_at_once() {
    let (g, s) = Game::contact().await;
    let contact = s["contacts"][0].clone();
    // The AI commands: an order takes the unit out of its hands.
    let attack = json!({ "type": "attack", "target": contact["contactId"] });
    let mut attacker = None;
    for (k, u) in units(&s, "inf").into_iter().enumerate() {
        let name = format!("attack-{k}");
        if g.orders(&[order(&name, id(u), attack.clone())]).await == [yes(&name)] {
            attacker = Some(id(u).to_owned());
            break;
        }
    }
    let attacker = attacker.expect("a battalion that can reach the contact");
    let after = g.sync(json!({})).await;
    assert_eq!((&unit(&after, &attacker)["order"], &unit(&after, &attacker)["manual"]), (&attack, &json!(true)));
    let last = g.rows("match_orders", "seq").await.pop().unwrap();
    assert_eq!((&last["issuer"], &last["unit_id"], &last["command"]["type"]), (&json!("human"), &json!(attacker), &json!("attack")));
    assert!(last["command"]["target"].as_str().unwrap().starts_with("defender-"));
    assert_eq!(last["hex"], contact["hex"]);
    assert_eq!(g.row().await["links"], json!({ "attacker": [[attacker, contact["contactId"]]], "defender": [] }));
    // The aim follows the contact as time goes on, and any other order but a patrol ends the attack.
    let hq = id(units(&s, "hq")[0]);
    let here = unit(&after, &attacker)["hex"].clone();
    let to = json!({ "q": here["q"], "r": here["r"].as_i64().unwrap() - 1 });
    let sent = g.orders(&[order("move", &attacker, json!({ "type": "move", "to": to })), stop("stop", hq)]).await;
    assert_eq!(sent, [yes("move"), yes("stop")]);
    let after = g.sync(json!({})).await;
    assert_eq!(unit(&after, &attacker)["order"], json!({ "type": "move", "to": to }));
    assert_eq!(g.row().await["links"]["attacker"], json!([]));

    // Given back to the AI, and all of it taken over.
    let two = json!([attacker, hq]);
    assert_eq!(g.control("back", json!({ "kind": "manual", "unitIds": two, "manual": false })).await, (200, yes("back")));
    let after = g.sync(json!({})).await;
    assert_eq!((&unit(&after, &attacker)["manual"], &unit(&after, hq)["manual"]), (&json!(false), &json!(false)));
    assert_eq!(g.control("mode", json!({ "kind": "setup", "setup": { "mode": "manual" } })).await, (200, yes("mode")));
    let after = g.sync(json!({})).await;
    assert_eq!((&after["command"]["setup"], &after["pending"]), (&json!({ "mode": "manual" }), &json!([])));
    assert_eq!(g.orders(&[stop("mine", &attacker)]).await, [yes("mine")]);
    assert_eq!(unit(&g.sync(json!({})).await, &attacker)["manual"], false);
    let external = json!({ "kind": "setup", "setup": { "mode": "external", "provider": "google" } });
    assert_eq!(g.control("ext", external).await, code(403, "external_ai_not_allowed"));
    assert_eq!(g.control("as", json!({ "kind": "pace", "paused": true, "as": "attacker" })).await, code(403, "forbidden"));
    assert_eq!(g.post("sync", json!({ "as": "defender" })).await, code(403, "forbidden"));
}

#[tokio::test]
async fn a_patrol_and_a_fire_mission_go_to_the_first_hex_that_the_rules_take() {
    let g = Game::battle("manual").await;
    g.pause("p").await;
    let s = g.sync(json!({})).await;
    for (branch, kind, key) in [("rec", "patrol", "to"), ("art", "fire", "at")] {
        let u = units(&s, branch)[0];
        let (q, r) = (u["hex"]["q"].as_i64().unwrap(), u["hex"]["r"].as_i64().unwrap());
        let near = (0..200).map(|k| {
            let hex = json!({ "q": q - 5 + k % 11, "r": r + 1 + k / 11 });
            order(&format!("{kind}-{k}"), id(u), json!({ "type": kind, key: hex }))
        });
        let all: Vec<Value> = near.collect();
        let sent = g.orders(&all).await;
        let taken = sent.iter().position(|a| a["accepted"] == true).unwrap_or_else(|| panic!("{kind}: {sent:?}"));
        let shown = g.rows("match_orders", "seq").await;
        assert!(shown.iter().any(|x| x["command"] == json!({ "type": kind, key: all[taken][key] }) && x["hex"] == all[taken][key]));
    }
}

#[tokio::test]
async fn the_pace_is_the_players() {
    let g = Game::battle("manual").await;
    let speed = |n: i32| json!({ "kind": "pace", "speed": n });
    g.pause("p1").await;
    let still = g.sync(json!({})).await;
    g.later(HOUR).await;
    let s = g.sync(json!({})).await;
    assert_eq!((&s["gameTime"], &s["pace"]), (&still["gameTime"], &json!({ "speed": 1, "paused": true, "fixed": false })));
    assert_eq!(g.control("p2", speed(10)).await, (200, yes("p2")));
    assert_eq!(g.sync(json!({})).await["gameTime"], still["gameTime"]);
    assert_eq!(g.control("p3", json!({ "kind": "pace", "paused": false })).await, (200, yes("p3")));
    // What passed while it was stopped does not count.
    g.later(6_000).await;
    let passed = g.sync(json!({})).await["gameTime"].as_i64().unwrap() - still["gameTime"].as_i64().unwrap();
    assert!((60..500).contains(&passed), "{passed}");
    for bad in [speed(3), speed(0), json!({ "kind": "pace", "speed": "2" }), json!({ "kind": "warp" }), json!({})] {
        assert_eq!(g.control("p4", bad.clone()).await, code(400, "invalid_request"), "{bad}");
    }
}

#[tokio::test]
async fn what_a_request_may_carry() {
    let g = Game::battle("manual").await;
    g.pause("p").await;
    let bad = code(400, "invalid_request");
    for name in ["", &"x".repeat(65), "a\u{0}b"] {
        assert_eq!(g.post("sync", json!({ "commands": [stop(name, "attacker-1")] })).await, bad, "{name:?}");
        assert_eq!(g.control(name, json!({ "kind": "pace" })).await, bad, "{name:?}");
    }
    let many = |n: usize| (0..n).map(|k| stop(&format!("m{k}"), "attacker-1")).collect::<Vec<_>>();
    assert_eq!(g.post("sync", json!({ "commands": many(201) })).await, bad);
    let big = stop("big", &"x".repeat(70_000));
    assert_eq!(g.post("sync", json!({ "commands": [big] })).await, bad);
    for (what, body) in [("move", json!({ "type": "move" })), ("hex", json!({ "type": "move", "to": { "q": "1", "r": 1 } })), ("type", json!({ "type": "dig" }))] {
        assert_eq!(g.post("sync", json!({ "commands": [order("x", "attacker-1", body)] })).await, bad, "{what}");
    }
    assert_eq!(g.counts().await[..2], [1, 1]);
    let whole = "가".repeat(64);
    assert_eq!(g.orders(&many(200)).await.len(), 200);
    assert_eq!(g.orders(&[stop(&whole, "attacker-1")]).await, [yes(&whole)]);
    let off = order("off", "attacker-2", json!({ "type": "move", "to": { "q": 99, "r": -1 } }));
    assert_eq!(g.orders(&[off, stop("dup", "attacker-2"), stop("dup", "nobody")]).await, [no("off", "bad_hex"), yes("dup"), yes("dup")]);
}

#[tokio::test]
async fn overlapping_requests_apply_each_command_once() {
    let _turn = CROWD.lock().await;
    let g = Game::battle("manual").await;
    g.pause("p").await;
    let before = g.counts().await;
    let sent = futures((0..24).map(|k| {
        let name = format!("c{}", k / 2);
        async { (g.orders(&[stop(&name, "attacker-2")]).await, name) }
    })).await;
    for (acks, name) in sent {
        assert_eq!(acks, [yes(&name)]);
    }
    assert_eq!(g.counts().await, before.map(|n| n + 12));

    // A withdrawal among them: each is answered, and nothing waits for the other in a ring.
    let all = futures((0..8).map(|k| {
        let commands = json!({ "commands": [stop(&format!("w{k}"), "attacker-2")] });
        let (g, path) = (&g, format!("/api/matches/{}/sync", g.id));
        async move {
            match k {
                3 => g.site.ask(g.who, "DELETE", "/api/me", Value::Null).await,
                5 => g.site.ask(g.who, "POST", "/api/matches", settings("dabu", "random")).await,
                _ => g.site.ask(g.who, "POST", &path, commands).await,
            }
        }
    })).await;
    assert!(all.iter().all(|r| [200, 204, 401].contains(&r.0)), "{all:?}");
    assert_eq!(g.row().await["end_reason"], "void");
}

/// Tests with many requests at once take turns: together they wait longer for a connection than `begin` allows.
static CROWD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// This test once more, as a program of its own.
fn child(test: &str, given: &str) -> std::process::Command {
    let mut c = std::process::Command::new(std::env::current_exe().unwrap());
    c.args(["--exact", test, "--nocapture"]).env("PLAY_CHILD", given);
    c
}

/// The line that a child waits for, or the one that it is ready.
async fn a_line(from: impl std::io::Read + Send + 'static, want: &'static str) {
    let read = move || std::io::BufRead::lines(std::io::BufReader::new(from)).any(|l| l.unwrap().contains(want));
    assert!(tokio::task::spawn_blocking(read).await.unwrap(), "{want}");
}

#[tokio::test(flavor = "multi_thread")]
async fn one_killed_before_it_saves_leaves_nothing() {
    const NAME: &str = "one_killed_before_it_saves_leaves_nothing";
    if let Ok(given) = std::env::var("PLAY_CHILD") {
        let (who, path) = given.split_once(' ').unwrap();
        let (site, who) = (Site::new().await, who.parse().unwrap());
        assert_eq!(site.ask(who, "POST", path, json!({})).await.0, 200);
        println!("ready");
        a_line(std::io::stdin(), "go").await;
        site.ask(who, "POST", path, json!({ "commands": [stop("kill", "attacker-2")] })).await;
        return;
    }
    let _turn = CROWD.lock().await;
    let g = Game::battle("manual").await;
    g.pause("p").await;
    let before = (g.row().await, g.counts().await);
    let piped = std::process::Stdio::piped;
    let mut one = child(NAME, &format!("{} /api/matches/{}/sync", g.who, g.id)).stdin(piped()).stdout(piped()).spawn().unwrap();
    a_line(one.stdout.take().unwrap(), "ready").await;
    // Reads pass, the first line that is added waits. The other tests wait too, so this is over soon.
    let gate = admin().await;
    gate.batch_execute("begin; lock table game.match_inputs in share mode").await.unwrap();
    std::io::Write::write_all(&mut one.stdin.take().unwrap(), b"go\n").unwrap();
    let saving = "select exists (select from pg_locks join pg_stat_activity using (pid)
        where application_name = $1 and relation = 'game.match_inputs'::regclass and not granted)";
    let name = site::pg::name(one.id());
    let start = std::time::Instant::now();
    while !g.admin.query_one(saving, &[&name]).await.unwrap().get::<_, bool>(0) {
        assert!(start.elapsed().as_secs() < 4, "it never came to save");
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    one.kill().unwrap();
    one.wait().unwrap();
    gate.batch_execute("commit").await.unwrap();
    // The same order once more is new to the server, and is taken once.
    assert_eq!(g.sync(json!({})).await["rev"], before.0["rev"]);
    assert_eq!((g.row().await, g.counts().await), before);
    assert_eq!(g.orders(&[stop("kill", "attacker-2")]).await, [yes("kill")]);
    assert_eq!(g.counts().await, before.1.map(|n| n + 1));
}

#[tokio::test]
async fn an_answer_is_given_again() {
    let g = Game::new(settings("dabu", "host_attacker")).await;
    // Before the battle an order is refused, and stays refused when it has begun.
    assert_eq!(g.orders(&[stop("early", "attacker-1")]).await, [no("early", "wrong_phase")]);
    assert_eq!(g.control("too-early", json!({ "kind": "pace", "paused": true })).await, code(409, "wrong_phase"));
    assert_eq!(g.counts().await, [1, 1, 0, 0]);
    g.done("loadout", army("manual")).await;
    g.done("deploy", json!({ "placements": [] })).await;
    assert_eq!(g.orders(&[stop("early", "attacker-1")]).await, [no("early", "wrong_phase")]);
    g.pause("too-early").await;
    let (good, bad) = (stop("good", "attacker-2"), stop("bad", "nobody"));
    let answers = [yes("good"), no("bad", "not_your_unit")];
    assert_eq!(g.orders(&[good.clone(), bad.clone()]).await, answers);
    let counts = g.counts().await;
    assert_eq!(counts, [4, 4, 1, 1]);
    // The same id with another order in it is the same command.
    assert_eq!(g.orders(&[bad.clone(), stop("good", "nobody")]).await, [no("bad", "not_your_unit"), yes("good")]);
    let run = json!({ "kind": "pace", "paused": false });
    assert_eq!(g.control("run", run.clone()).await, (200, yes("run")));
    g.pause("halt").await;
    // An old "go on" that comes late does not start it again.
    assert_eq!(g.control("run", run.clone()).await, (200, yes("run")));
    assert_eq!(g.sync(json!({})).await["pace"]["paused"], true);
    g.done("resign", Value::Null).await;
    assert_eq!(g.orders(&[good, bad, stop("late", "attacker-2")]).await, [&answers[..], &[no("late", "match_ended")]].concat());
    assert_eq!(g.control("run", run.clone()).await, (200, yes("run")));
    assert_eq!(g.control("late", run).await, code(409, "match_ended"));
    let after = g.counts().await;
    assert_eq!(after, [6, 6, 1, 1]);
}

#[tokio::test]
async fn manual_is_all_or_nothing() {
    let g = Game::battle("builtin").await;
    g.pause("p").await;
    let set = async |name: &str, units: Value| g.control(name, json!({ "kind": "manual", "unitIds": units, "manual": true })).await;
    let before = g.sync(json!({})).await;
    // An enemy unit and one that does not exist: the same words.
    assert_eq!(set("theirs", json!(["attacker-2", "defender-2"])).await, (200, no("theirs", "not_your_unit")));
    assert_eq!(set("nobody", json!(["attacker-2", "defender-99"])).await, (200, no("nobody", "not_your_unit")));
    let mut after = g.sync(json!({})).await;
    assert!(after["rev"].as_i64() > before["rev"].as_i64());
    after["rev"] = before["rev"].clone();
    assert_eq!(after, before);
    for bad in [json!([]), json!(["attacker-2", "attacker-2"]), json!("attacker-2")] {
        assert_eq!(set("bad", bad.clone()).await, code(400, "invalid_request"), "{bad}");
    }
    assert_eq!(set("mine", json!(["attacker-2", "attacker-3"])).await, (200, yes("mine")));
    let after = g.sync(json!({})).await;
    let manual: Vec<&str> = after["myUnits"].as_array().unwrap().iter().filter(|u| u["manual"] == true).map(id).collect();
    assert_eq!(manual, ["attacker-2", "attacker-3"]);
    // Every unit in it counts.
    assert_eq!(g.counts().await[..2], [1 + 2 + 2 + 2, 4]);
}

#[tokio::test]
async fn the_cap_counts_everything_but_retries() {
    let g = Game::battle("manual").await;
    g.pause("p").await;
    g.set("command_count = 9990").await;
    let some = |from: usize, to: usize| (from..to).map(|k| stop(&format!("c{k}"), "attacker-2")).collect::<Vec<_>>();
    assert_eq!(g.orders(&some(0, 7)).await.len(), 7);
    // A refused one counts, one that was answered before does not.
    assert_eq!(g.orders(&[stop("bad", "nobody"), stop("c0", "attacker-2")]).await, [no("bad", "not_your_unit"), yes("c0")]);
    let full = |name: &str| no(name, "too_many_commands");
    assert_eq!(g.orders(&some(7, 11)).await, [yes("c7"), yes("c8"), full("c9"), full("c10")]);
    let counts = g.counts().await;
    assert_eq!(counts[..2], [10_000, 11]);
    assert_eq!(g.orders(&some(7, 11)).await, [yes("c7"), yes("c8"), full("c9"), full("c10")]);
    let pace = |speed: Option<i32>, paused: Option<bool>| json!({ "kind": "pace", "speed": speed, "paused": paused });
    assert_eq!(g.control("x", json!({ "kind": "setup", "setup": { "mode": "builtin" } })).await, (200, full("x")));
    assert_eq!(g.control("x", pace(Some(2), Some(false))).await, (200, full("x")));
    // Going on is always possible, however often, and leaves no trace but its effect.
    for _ in 0..2 {
        assert_eq!(g.control("go", pace(None, Some(false))).await, (200, yes("go")));
        assert_eq!(g.sync(json!({})).await["pace"], json!({ "speed": 1, "paused": false, "fixed": false }));
    }
    assert_eq!(g.control("x", pace(None, Some(true))).await, (200, full("x")));
    assert_eq!(g.counts().await, counts);
    // Over, it answers as before.
    g.later(HOUR).await;
    assert_eq!(g.orders(&[stop("c0", "attacker-2"), stop("c9", "attacker-2"), stop("new", "x")]).await, [yes("c0"), full("c9"), full("new")]);
    assert_eq!(g.control("x", pace(None, Some(true))).await, (200, full("x")));
    assert_eq!(g.control("go", pace(None, Some(false))).await, (200, yes("go")));
    assert_eq!(g.post("resign", Value::Null).await, code(409, "match_ended"));
    assert_eq!(g.counts().await, counts);

    // Five are left: six at once are too many, one after that is not.
    let g = Game::battle("builtin").await;
    g.pause("p").await;
    g.set("command_count = 9995").await;
    let six: Vec<String> = (1..=6).map(|k| format!("attacker-{k}")).collect();
    assert_eq!(g.control("six", json!({ "kind": "manual", "unitIds": six, "manual": true })).await, (200, full("six")));
    assert_eq!(g.orders(&[stop("one", "attacker-2")]).await, [yes("one")]);
    assert_eq!(g.counts().await[..2], [9996, 2]);
}

#[tokio::test]
async fn giving_up_ends_the_match() {
    let g = Game::new(settings("dabu", "host_attacker")).await;
    g.done("resign", json!({ "during": "loadout" })).await;
    let s = g.sync(json!({})).await;
    assert_eq!((&s["result"]["endReason"], &s["result"]["voidReason"], &s["result"]["standing"]), (&json!("void"), &json!("setup"), &Value::Null));
    assert_eq!(s["opponent"]["faction"], Value::Null);
    assert_eq!(g.rows("results", "side").await, Vec::<Value>::new());

    let g = Game::new(settings("dabu", "host_attacker")).await;
    g.done("loadout", army("builtin")).await;
    for body in [Value::Null, json!({ "during": "loadout" })] {
        assert_eq!(g.post("resign", body).await, code(409, "wrong_phase"));
    }
    g.done("deploy", json!({ "placements": [] })).await;
    g.later(400_000).await;
    assert_eq!(g.post("resign", json!({ "during": "loadout" })).await, code(409, "wrong_phase"));
    // The refusal kept what the time had brought.
    assert!(g.row().await["minute"].as_i64().unwrap() >= 400);
    g.later(100_000).await;
    g.done("resign", Value::Null).await;
    let row = g.row().await;
    assert_eq!((&row["end_reason"], &row["end_side"], &row["state"]), (&json!("resign"), &json!("attacker"), &Value::Null));
    assert!(row["end_minute"].as_i64().unwrap() >= 500);
    assert_eq!(row["end_hash"], played(&g).await);
    let r = g.sync(json!({})).await["result"].clone();
    assert_eq!((&r["verdict"], &r["endReason"], &r["standing"]["pointsGained"]), (&json!("loss"), &json!("resign"), &json!(0)));
    assert_eq!(g.post("resign", Value::Null).await, code(409, "match_ended"));

    // Too late: the time was up while nobody asked, and that is what stands.
    let g = Game::battle("builtin").await;
    g.later(HOUR).await;
    assert_eq!(g.post("resign", Value::Null).await, code(409, "match_ended"));
    let results = g.rows("results", "side").await;
    assert_eq!((results.len(), &results[0]["end_reason"]), (1, &json!("time")));
}

/// The season is the quarter in Korea, nine hours before the one in UTC.
#[tokio::test]
async fn a_battle_counts_for_the_quarter_in_korea_in_which_it_ended() {
    for (end, season) in [("2026-12-31T14:59:59.999Z", "2026-4"), ("2026-12-31T15:00:00.000Z", "2027-1")] {
        let g = Game::battle("builtin").await;
        g.set(&format!("anchor_at = timestamptz '{end}' - interval '2160 s', anchor_milli = 0")).await;
        assert_eq!(g.sync(json!({})).await["result"]["endReason"], "time");
        let sql = "select board_season, ended_at = $2::text::timestamptz from game.results where match_id = $1";
        let row = g.admin.query_one(sql, &[&g.id, &end]).await.unwrap();
        assert_eq!((row.get(0), row.get(1)), (season, true), "{end}");
    }
}

#[tokio::test]
async fn a_battle_given_up_after_a_long_stop_ends_when_it_is_given_up() {
    let g = Game::battle("manual").await;
    g.pause("p").await;
    g.later(30 * 24 * HOUR).await;
    let before = g.admin.query_one("select clock_timestamp()::text", &[]).await.unwrap().get::<_, String>(0);
    g.done("resign", Value::Null).await;
    // The server counts in whole milliseconds.
    let sql = "select m.ended_at between $2::text::timestamptz - interval '1 ms' and clock_timestamp() + interval '1 ms',
            r.ended_at = m.ended_at, r.board_season = extract(year from k) || '-' || extract(quarter from k)
        from game.matches m join game.results r on r.match_id = m.id, lateral (select m.ended_at at time zone 'Asia/Seoul') as x(k)
        where m.id = $1";
    let row = g.admin.query_one(sql, &[&g.id, &before]).await.unwrap();
    assert_eq!([0, 1, 2].map(|i| row.get::<_, bool>(i)), [true; 3]);
}

#[tokio::test]
async fn an_ended_match_is_only_read() {
    let g = Game::battle("builtin").await;
    g.later(HOUR).await;
    let first = g.sync(json!({})).await;
    let marks = "select m.xmin::text || ' ' || r.xmin::text from game.matches m join game.results r on r.match_id = m.id where m.id = $1";
    let mark: String = g.admin.query_one(marks, &[&g.id]).await.unwrap().get(0);
    for k in 0..5 {
        let mut again = g.sync(json!({ "commands": [stop(&format!("x{k}"), "attacker-1")] })).await;
        assert_eq!(again["acks"], json!([no(&format!("x{k}"), "match_ended")]));
        again["acks"] = json!([]);
        assert_eq!(again, first);
    }
    assert_eq!(g.admin.query_one(marks, &[&g.id]).await.unwrap().get::<_, String>(0), mark);
}

/// The quarter that it is in Korea.
async fn this_season(admin: &Client) -> String {
    let sql = "select extract(year from k) || '-' || extract(quarter from k) from (select now() at time zone 'Asia/Seoul') as x(k)";
    admin.query_one(sql, &[]).await.unwrap().get(0)
}

/// Nine matches are not enough for the board, and the tenth ends while many ask at once.
#[tokio::test]
async fn a_battle_counts_once_however_many_ask_as_it_ends() {
    let _turn = CROWD.lock().await;
    let g = Game::battle("builtin").await;
    past(&g.admin, g.who, &this_season(&g.admin).await, "rok", &[(1, 0); 9]).await;
    assert_eq!(g.standing().await["boards"][0]["rank"], Value::Null);
    g.later(HOUR).await;
    let all = futures((0..24).map(|k| {
        let g = &g;
        async move {
            match k % 3 {
                0 => g.post("sync", json!({})).await,
                1 => (200, g.standing().await),
                _ => g.post("resign", Value::Null).await,
            }
        }
    })).await;
    assert_eq!(g.rows("results", "side").await.len(), 1);
    let record = g.standing().await;
    let mine = &record["boards"][0];
    let [wins, draws, losses] = ["wins", "draws", "losses"].map(|k| mine[k].as_i64().unwrap());
    assert_eq!((wins + draws + losses, mine["points"].as_i64().unwrap()), (10, wins * 3 + draws));
    assert_eq!((&record["matches"][0]["matchId"], record["matches"].as_array().unwrap().len()), (&json!(g.id.to_string()), 10));
    let ended = g.sync(json!({})).await;
    let standing = &ended["result"]["standing"];
    assert_eq!((&standing["rankBefore"], &standing["rankAfter"]), (&Value::Null, &mine["rank"]));
    assert!(mine["rank"].is_i64());
    for (k, (status, answer)) in all.into_iter().enumerate() {
        let want = [(200, ended.clone()), (200, record.clone()), code(409, "match_ended")];
        assert_eq!((status, answer), want[k % 3]);
    }
    let me = g.site.ask(g.who, "GET", "/api/me", Value::Null).await.1;
    let (_, _, board) = g.site.open("/api/leaderboard?board=vs_builtin").await;
    let rows: Vec<&Value> = board["rows"].as_array().unwrap().iter().filter(|r| r["displayName"] == me["displayName"]).collect();
    assert_eq!(rows.len(), 1);
    for key in ["rank", "points", "wins", "draws", "losses"] {
        assert_eq!(rows[0][key], mine[key], "{key}");
    }
}

#[tokio::test]
async fn a_result_tells_the_rank_before_and_after_it() {
    // The battle ends in February of a year of its own, where `mine` and those of a rival are all there is.
    let ranks = async |year: i32, mine: &[(i32, i32)], rival: &[(i32, i32)]| {
        let g = Game::new(settings("dabu", "host_attacker")).await;
        g.set("seed = 1").await;
        g.done("loadout", army("manual")).await;
        g.done("deploy", json!({ "placements": [] })).await;
        past(&g.admin, g.who, &format!("{year}-1"), "rok", mine).await;
        past(&g.admin, player(&g.site).await, &format!("{year}-1"), "rok", rival).await;
        g.set(&format!("anchor_at = '{year}-02-01', anchor_milli = 0")).await;
        let first = g.sync(json!({})).await;
        assert_eq!(g.sync(json!({})).await, first);
        let standing = &first["result"]["standing"];
        assert_eq!(standing["counted"], true);
        (first["result"]["verdict"].clone(), standing["rankBefore"].clone(), standing["rankAfter"].clone())
    };
    // Whoever does nothing for 36 hours loses.
    let lost = json!("decisive_loss");
    assert_eq!(ranks(1991, &[(3, 2); 8], &[]).await, (lost.clone(), Value::Null, Value::Null));
    assert_eq!(ranks(1992, &[(3, 2); 9], &[]).await, (lost.clone(), Value::Null, json!(1)));
    // As many points and wins as the rival and one more in the difference, which the defeat takes away.
    let rival = [&[(3, 2); 9][..], &[(3, 1)]].concat();
    assert_eq!(ranks(1993, &[(3, 2); 10], &rival).await, (lost, json!(1), json!(2)));
}

#[tokio::test]
async fn a_void_match_changes_no_record_and_no_rank() {
    let g = Game::battle("builtin").await;
    past(&g.admin, g.who, &this_season(&g.admin).await, "rok", &[(0, -9); 10]).await;
    let before = g.standing().await;
    assert_eq!((&before["boards"][0]["losses"], before["matches"].as_array().unwrap().len()), (&json!(10), 10));
    g.set("rule_version = 'core-0'").await;
    let after = g.standing().await;
    assert_eq!(g.row().await["end_reason"], "void");
    assert_eq!(g.rows("results", "side").await, Vec::<Value>::new());
    assert_eq!((&after["boards"][0]["losses"], &after["boards"][0]["points"], &after["matches"]), (&json!(10), &json!(0), &before["matches"]));
}

#[tokio::test]
async fn a_match_that_cannot_be_read_does_not_hide_the_record() {
    let g = Game::battle("builtin").await;
    past(&g.admin, g.who, "1994-1", "rok", &[(3, 2); 2]).await;
    g.set("state = null, setup = '{}'").await;
    let row = g.row().await;
    assert_eq!(g.standing().await["matches"].as_array().unwrap().len(), 2);
    assert_eq!(g.row().await, row);
}

#[tokio::test]
async fn answers_name_no_enemy_that_is_not_seen() {
    let g = Game::new(settings("dabu", "host_attacker")).await;
    g.set("seed = 3141592653").await;
    let mut said: Vec<String> = Vec::new();
    said.push(g.sync(json!({})).await.to_string());
    g.done("loadout", army("builtin")).await;
    let s = g.sync(json!({})).await;
    assert!(s["myUnits"].as_array().unwrap().iter().all(|u| id(u).starts_with("attacker-")));
    said.push(s.to_string());
    let hidden = put_at(&g.row().await["setup"], "defender");
    said.push(g.post("deploy", json!({ "placements": [{ "unitId": "defender-1", "hex": hidden }] })).await.1.to_string());
    g.done("deploy", json!({ "placements": [] })).await;
    let (mut seen, mut unseen) = (0, 0);
    for k in 0..5 {
        g.later(300_000).await;
        assert_eq!(g.control(&format!("p{k}"), json!({ "kind": "pace", "paused": true })).await.0, 200);
        let s = g.sync(json!({})).await;
        // The ledger of the core, and where the enemy really is.
        let b = g.truth().await;
        let hex = |i: u16| json!({ "q": i as i32 % 44, "r": i as i32 / 44 });
        let state = b.state();
        let mut ledger: Vec<String> = state.sight[0].contacts.iter().map(|c| format!("c{} {}", c.no, hex(c.idx))).collect();
        let mut shown: Vec<String> =
            s["contacts"].as_array().unwrap().iter().map(|c| format!("{} {}", c["contactId"].as_str().unwrap(), c["hex"])).collect();
        ledger.sort();
        shown.sort();
        assert_eq!(shown, ledger);
        seen += ledger.len();
        unseen += state.units.iter().filter(|u| u.id.starts_with("defender") && u.alive).count() - ledger.len();
        // A target that is not shown, whatever it is.
        let next = state.sight[0].contacts.iter().map(|c| c.no).max().unwrap_or(0) + 1;
        let targets = [format!("c{next}"), "c0".into(), "defender-1".into(), "defender-99".into(), "nothing".into()];
        let guess: Vec<Value> = targets.iter().enumerate()
            .map(|(n, t)| order(&format!("g{k}-{n}"), "attacker-2", json!({ "type": "attack", "target": t }))).collect();
        let acks = g.orders(&guess).await;
        assert!(acks.iter().all(|a| a["reason"] == "target_not_visible"), "{acks:?}");
        let theirs = json!({ "kind": "manual", "unitIds": ["defender-1"], "manual": true });
        said.push(g.control(&format!("t{k}"), theirs).await.1.to_string());
        for since in ["0", "3", "100000"] {
            let s = g.sync(json!({ "since": since })).await;
            assert_eq!(s["cursor"], g.rows("match_events", "seq").await.len().to_string());
            said.push(s.to_string());
        }
        for after in [0, 2, 100_000] {
            let (status, log) = g.site.ask(g.who, "GET", &format!("/api/matches/{}/ai-log?after={after}", g.id), Value::Null).await;
            let mine = g.rows("match_orders", "seq").await.iter().filter(|o| o["side"] == "attacker" && o["issuer"] == "builtin_ai").count();
            assert_eq!((status, log["entries"].as_array().unwrap().len()), (200, mine.saturating_sub(after)));
            said.push(log.to_string());
        }
        assert_eq!(g.control(&format!("r{k}"), json!({ "kind": "pace", "paused": false })).await.0, 200);
    }
    assert!(seen > 0 && unseen > 0, "{seen} seen, {unseen} not");
    g.later(HOUR).await;
    said.push(g.sync(json!({})).await.to_string());
    for text in said {
        assert!(!text.contains("defender-") && !text.contains("3141592653") && !text.contains("seed"), "{text}");
    }
}

/// Where the first unit of a side stands.
fn put_at(setup: &Value, side: &str) -> Value {
    setup["sides"][side]["deployment"][0]["hex"].clone()
}

#[tokio::test]
async fn the_log_of_the_ai_is_that_of_the_players_side() {
    let g = Game::battle("builtin").await;
    g.later(400_000).await;
    g.sync(json!({})).await;
    g.pause("p").await;
    assert_eq!(g.orders(&[stop("mine", "attacker-2")]).await, [yes("mine")]);
    let log = async |after: &str| g.site.ask(g.who, "GET", &format!("/api/matches/{}/ai-log{after}", g.id), Value::Null).await;
    let (status, all) = log("").await;
    assert_eq!((status, &all["summary"]), (200, &json!({ "calls": 0, "avgResponseMs": null, "fallbacks": 0, "tokens": 0 })));
    let entries = all["entries"].as_array().unwrap();
    assert!(entries.len() > 3);
    let given: Vec<Value> = g.rows("match_orders", "seq").await.into_iter().filter(|o| o["side"] == "attacker" && o["issuer"] == "builtin_ai").collect();
    assert_eq!(given.len(), entries.len());
    for (e, o) in entries.iter().zip(&given) {
        assert_eq!(keys(e), ["at", "command", "commander", "hex", "reason", "unitId"]);
        assert_eq!((&e["at"], &e["unitId"], &e["command"], &e["hex"], &e["commander"]),
            (&o["at"], &o["unit_id"], &o["command"]["type"], &o["hex"], &json!("builtin")));
        // A sentence, not the code.
        assert!(e["reason"] != o["reason"] && !e["reason"].as_str().unwrap().is_ascii(), "{e}");
    }
    assert_eq!(log("?after=0").await.1, all);
    assert_eq!(log("?after=2").await.1["entries"], json!(entries[2..]));
    for bad in ["?after=-1", "?after=x", "?after=", "?after=99999999999999999999"] {
        assert_eq!(log(bad).await, code(400, "invalid_request"), "{bad}");
    }
    let stranger = player(&g.site).await;
    for path in [format!("/api/matches/{}/ai-log", g.id), "/api/matches/none/ai-log".into()] {
        assert_eq!(g.site.ask(stranger, "GET", &path, Value::Null).await, code(404, "match_not_found"));
    }
}

/// Runs itself once more as a child to read what the server writes.
#[tokio::test(flavor = "multi_thread")]
async fn a_match_leaves_numbers_in_the_log_and_nothing_of_the_player() {
    const NAME: &str = "a_match_leaves_numbers_in_the_log_and_nothing_of_the_player";
    if std::env::var_os("PLAY_CHILD").is_some() {
        let g = Game::battle("builtin").await;
        g.later(60_000).await;
        g.orders(&[stop("hunter2", "attacker-2"), stop("hunter3", "nobody")]).await;
        println!("private {} {}", g.who, g.row().await["seed"]);
        return;
    }
    let out = child(NAME, "1").output().unwrap();
    let text = String::from_utf8([out.stdout, out.stderr].concat()).unwrap();
    assert!(out.status.success(), "{text}");
    let private = text.lines().find_map(|l| l.split_once("private ")).unwrap().1.to_owned();
    let lines: Vec<Value> = text.lines().filter_map(|l| serde_json::from_str(&l[l.find('{')?..]).ok()).collect();
    let written = lines.iter().map(Value::to_string).collect::<String>();
    for secret in private.split(' ').chain(["hunter", "attacker", "@", "stop", "rok"]) {
        assert!(!written.contains(secret), "{secret}: {written}");
    }
    let sync = lines.iter().find(|l| l["route"] == "/api/matches/{id}/sync").unwrap();
    let play = &sync["play"];
    assert_eq!(keys(play), ["commands", "core_ms", "match", "minutes", "rejected"]);
    assert!(play["minutes"].as_i64().unwrap() >= 60 && play["core_ms"].is_u64() && sync["db_ms"].is_u64());
    assert_eq!((&play["commands"], &play["rejected"]), (&json!(2), &json!(1)));
}
