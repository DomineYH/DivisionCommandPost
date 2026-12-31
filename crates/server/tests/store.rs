//! The tables of `game` and the queries on them, against a real server: run through `scripts/with-postgres.sh`.
#[path = "kit/pg.rs"]
mod pg;

use game_server::db::Db;
use game_server::store::User;
use pg::{admin, db};
use rules_core::data::SHIPPED;
use rules_core::replay::replay_end_hash;
use rules_core::types::Side;
use serde_json::{Value, json};
use tokio_postgres::types::Type;
use uuid::Uuid;

const ORDERS: &str = include_str!("../../replay/fixtures/replay-orders-core-4.json");
const SERVED: &str = include_str!("../../replay/fixtures/replay-served-core-4.json");

/// What a statement of the server's role answers, in a transaction of its own that is kept if it passes.
async fn run(db: &Db, sql: &str) -> Result<(), Option<String>> {
    let mut tx = db.begin().await.unwrap();
    tx.query(sql, &[]).await.map_err(|e| e.sqlstate)?;
    tx.commit().await.unwrap();
    Ok(())
}

fn refused(code: &str) -> Result<(), Option<String>> {
    Err(Some(code.into()))
}

async fn enter(db: &Db, id: Uuid) -> User {
    User::enter(&mut db.begin().await.unwrap(), id).await.unwrap().unwrap()
}

async fn user(db: &Db) -> Uuid {
    let mut tx = db.begin().await.unwrap();
    let sql = "insert into game.profiles (user_id) values (gen_random_uuid()) returning user_id";
    let id = tx.query(sql, &[]).await.unwrap()[0].get(0);
    tx.commit().await.unwrap();
    id
}

/// A battle of `attacker` against the built-in AI with the record of a replay, up to `minute`.
async fn battle(db: &Db, attacker: Uuid, replay: &str, minute: i32) -> Uuid {
    let r: Value = serde_json::from_str(replay).unwrap();
    let side = |k: &str| {
        let s = &r["sides"][k];
        json!({ "faction": s["faction"], "loadout": s["loadout"], "deployment": s["deployment"] })
    };
    let sides = json!({ "attacker": side("attacker"), "defender": side("defender") });
    let setup = json!({ "sides": sides, "commanders": r["commanders"] });
    let text = |k: &str| r[k].as_str().unwrap();
    let mut tx = db.begin().await.unwrap();
    let sql = "insert into game.matches (kind, map_id, season, credits, attacker_user_id, seed, rule_version, data_version,
            phase, setup, speed, minute, anchor_at)
        values ('solo', $1, 'summer', 100, $2, $3, $4, $5, 'battle', $6, 1, $7, now()) returning id";
    let rows = tx.query(sql, &[
        (&text("mapId"), Type::TEXT),
        (&attacker, Type::UUID),
        (&r["seed"].as_i64().unwrap(), Type::INT8),
        (&text("ruleVersion"), Type::TEXT),
        (&text("dataVersion"), Type::TEXT),
        (&setup, Type::JSONB),
        (&minute, Type::INT4),
    ]).await.unwrap();
    let id: Uuid = rows[0].get(0);
    // The last first: `seq` tells the order, not the place in the table.
    for (seq, x) in r["inputs"].as_array().unwrap().iter().enumerate().rev() {
        let mut input = x.clone();
        input.as_object_mut().unwrap().retain(|k, _| k != "at" && k != "order");
        let (seq, at) = (seq as i32, x["at"].as_i64().unwrap() as i32);
        if at <= minute {
            let sql = "insert into game.match_inputs (match_id, seq, at, input) values ($1, $2, $3, $4)";
            let row = [(&id as _, Type::UUID), (&seq as _, Type::INT4), (&at as _, Type::INT4), (&input as _, Type::JSONB)];
            tx.query(sql, &row).await.unwrap();
        }
    }
    tx.commit().await.unwrap();
    id
}

#[tokio::test]
async fn the_browser_reaches_no_table_even_with_the_schema_opened() {
    let db = db();
    let u = user(&db).await;
    let saved = format!("insert into game.loadouts (user_id, name, faction, units) values ('{u}', 'a', 'rok', '[]')");
    run(&db, &saved).await.unwrap();
    let admin = admin().await;
    let list = "select c.oid::regclass::text, c.relrowsecurity, (select count(*) from pg_policy where polrelid = c.oid), a.attname::text
        from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum = 1
        where c.relnamespace = 'game'::regnamespace and c.relkind not in ('i', 'S', 't')";
    let tables = admin.query(list, &[]).await.unwrap();
    assert!(tables.len() >= 8);
    for t in &tables {
        let (name, rls, policies, column): (String, bool, i64, String) = (t.get(0), t.get(1), t.get(2), t.get(3));
        assert!(rls && policies == 0, "{name}");
        for role in ["anon", "authenticated"] {
            for sql in [
                format!("select from {name}"),
                format!("insert into {name} default values"),
                format!("update {name} set {column} = default"),
                format!("delete from {name}"),
            ] {
                let e = admin.batch_execute(&format!("begin; set local role {role}; {sql}")).await.unwrap_err();
                assert_eq!(e.code().unwrap().code(), "42501", "{role}: {sql}");
                admin.batch_execute("rollback").await.unwrap();
            }
            // Someone turns the Data API on and grants all: the rows stay hidden.
            let open = format!("grant usage on schema game to {role}; grant all on {name} to {role}; set local role {role}");
            admin.batch_execute(&format!("begin; {open}")).await.unwrap();
            let seen = admin.query_one(&format!("select count(*) from {name}"), &[]).await.unwrap();
            assert_eq!(seen.get::<_, i64>(0), 0, "{role}: {name}");
            admin.batch_execute("rollback").await.unwrap();
        }
    }
    // No column named after an e-mail, and nothing outside that the browser may read.
    let mail = "select count(*) from information_schema.columns where table_schema = 'game' and column_name ~* 'mail'";
    let open = "select count(*) from pg_class where relkind in ('r', 'v', 'm', 'p', 'f')
        and relnamespace not in ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
        and (has_table_privilege('anon', oid, 'select') or has_table_privilege('authenticated', oid, 'select'))";
    for sql in [mail, open] {
        assert_eq!(admin.query_one(sql, &[]).await.unwrap().get::<_, i64>(0), 0, "{sql}");
    }
}

/// A trigger runs its function without asking for the right to execute.
#[tokio::test]
async fn no_function_is_open_to_all_or_looks_names_up_in_the_callers_path() {
    let sql = "select p.oid::regprocedure::text, coalesce('search_path=\"\"' = any (p.proconfig), false),
            exists (select from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) where grantee = 0)
        from pg_proc p where p.pronamespace = 'game'::regnamespace";
    let functions = admin().await.query(sql, &[]).await.unwrap();
    assert!(!functions.is_empty());
    for f in &functions {
        let (name, fixed, public): (String, bool, bool) = (f.get(0), f.get(1), f.get(2));
        assert!(fixed && !public, "{name}: fixed path {fixed}, open to all {public}");
    }
}

#[tokio::test]
async fn a_loadout_is_seen_and_deleted_by_its_user_only() {
    let db = db();
    let id = user(&db).await;
    let (mine, other) = (enter(&db, id).await, enter(&db, user(&db).await).await);
    let units = json!([{ "typeId": "rok-reg", "count": 2 }]);
    let mut tx = db.begin().await.unwrap();
    let sql = "insert into game.loadouts (user_id, name, faction, units, created_at)
        values ($1, $2, 'rok', $3, now() + $4 * interval '1 second') returning id::text";
    let mut saved = Vec::new();
    for (name, second) in [("첫 편성", 0), ("다음 편성", 1)] {
        let row = [(&id as _, Type::UUID), (&name as _, Type::TEXT), (&units as _, Type::JSONB), (&second as _, Type::INT4)];
        let id: String = tx.query(sql, &row).await.unwrap()[0].get(0);
        saved.push(json!({ "id": id, "name": name, "faction": "rok", "units": units }));
    }
    let id = saved[0]["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(mine.loadouts(&mut tx).await.unwrap(), saved);
    assert_eq!(other.loadouts(&mut tx).await.unwrap(), Vec::<Value>::new());
    other.delete_loadout(&mut tx, id).await.unwrap();
    assert_eq!(mine.loadouts(&mut tx).await.unwrap(), saved);
    mine.delete_loadout(&mut tx, id).await.unwrap();
    assert_eq!(mine.loadouts(&mut tx).await.unwrap(), saved[1..]);
}

#[tokio::test]
async fn a_match_is_locked_by_its_players_only() {
    let db = db();
    let (a, b) = (user(&db).await, user(&db).await);
    let (mine, rival, other) = (enter(&db, a).await, enter(&db, b).await, enter(&db, user(&db).await).await);
    let id = battle(&db, a, SERVED, 0).await;
    run(&db, &format!("update game.matches set kind = 'friendly', defender_user_id = '{b}' where id = '{id}'")).await.unwrap();
    let mut tx = db.begin().await.unwrap();
    assert_eq!(rival.lock_match(&mut tx, id).await.unwrap().unwrap().side, Side::Defender);
    assert_eq!(mine.lock_match(&mut tx, id).await.unwrap().unwrap().side, Side::Attacker);
    // Neither waits for the lock: a stranger is told at once what is told of a match that is not there.
    let mut second = db.begin().await.unwrap();
    second.query("set local lock_timeout = '100ms'", &[]).await.unwrap();
    assert!(other.lock_match(&mut second, id).await.unwrap().is_none());
    assert!(mine.lock_match(&mut second, Uuid::nil()).await.unwrap().is_none());
    // The player's second request does.
    assert_eq!(mine.lock_match(&mut second, id).await.err().unwrap().sqlstate.as_deref(), Some("55P03"));
}

#[tokio::test]
async fn without_its_snapshot_a_battle_is_the_same() {
    let db = db();
    for (json, minutes) in [(ORDERS, vec![111, 180]), (SERVED, vec![150])] {
        let r = rules_replay::parse(SHIPPED, json).unwrap();
        for minute in minutes {
            let given: Vec<_> = r.inputs.iter().filter(|x| x.at <= minute).cloned().collect();
            let want = replay_end_hash(SHIPPED, &r.setup, &given, minute).unwrap();
            if minute == r.duration {
                assert_eq!(want, r.end_hash);
            }
            let who = user(&db).await;
            let u = enter(&db, who).await;
            let id = battle(&db, who, json, minute).await;
            let mut tx = db.begin().await.unwrap();
            let m = u.lock_match(&mut tx, id).await.unwrap().unwrap();
            for what in ["state = '\\x00'", "state = null"] {
                tx.query(&format!("update game.matches set {what} where id = '{id}'"), &[]).await.unwrap();
                assert_eq!(m.rebuild(&mut tx).await.unwrap().hash(), want, "{minute}: {what}");
            }
            tx.query(&format!("update game.matches set data_version = 'x' where id = '{id}'"), &[]).await.unwrap();
            assert_eq!(m.rebuild(&mut tx).await.err().unwrap().kind, "record");
        }
    }
}

#[tokio::test]
async fn commands_are_counted_up_and_an_ended_match_stays() {
    let db = db();
    let u = user(&db).await;
    let id = battle(&db, u, SERVED, 0).await;
    let set = |what: &str| format!("update game.matches set {what} where id = '{id}'");
    run(&db, &set("command_count = 5")).await.unwrap();
    assert_eq!(run(&db, &set("command_count = 4")).await, refused("23514"));
    let end = "phase = 'ended', state = null, ended_at = now(), end_reason =";
    for bad in [
        format!("{end} 'void', end_minute = 0, end_hash = 'x'"),
        format!("{end} 'void', end_side = 'attacker'"),
        format!("{end} 'time'"),
        format!("{end} 'time', end_minute = 0"),
        format!("{end} 'time', end_minute = 0, end_hash = 'x', end_side = 'attacker'"),
        format!("{end} 'time', end_minute = 0, end_hash = 'x', rule_version = null, data_version = null"),
        format!("{end} 'resign', end_minute = 0, end_hash = 'x'"),
        "phase = 'ended', state = null, ended_at = now()".into(),
        "phase = 'ended', state = '\\x00', ended_at = now(), end_reason = 'void'".into(),
        "phase = 'ended', state = null, ended_at = now(), end_reason = 'void', data_version = null".into(),
        "end_reason = 'time'".into(),
        "end_hash = 'x'".into(),
        "end_minute = 1".into(),
        "rule_version = null".into(),
        "rule_version = null, data_version = null".into(),
        "attacker_user_id = null".into(),
    ] {
        assert_eq!(run(&db, &set(&bad)).await, refused("23514"), "{bad}");
    }
    let resign = format!("{end} 'resign', end_side = 'attacker', end_minute = 0, end_hash = 'x', command_count = 6");
    run(&db, &set(&resign)).await.unwrap();
    for late in ["command_count = 7", "command_count = 6", "end_hash = null", "phase = 'battle'"] {
        assert_eq!(run(&db, &set(late)).await, refused("23514"), "{late}");
    }
}

#[tokio::test]
async fn a_user_has_one_unfinished_solo_match_on_either_side() {
    let db = db();
    let u = user(&db).await;
    let first = battle(&db, u, SERVED, 0).await;
    let second = format!("insert into game.matches (kind, map_id, season, credits, defender_user_id, seed, speed)
        values ('solo', 'dabu', 'summer', 100, '{u}', 1, 1)");
    assert_eq!(run(&db, &second).await, refused("23505"));
    let void = "update game.matches set phase = 'ended', ended_at = now(), end_reason = 'void'";
    run(&db, &format!("{void} where id = '{first}'")).await.unwrap();
    run(&db, &second).await.unwrap();
    // A match given up before its battle has neither versions nor a hash.
    run(&db, &format!("{void} where defender_user_id = '{u}'")).await.unwrap();
}

#[tokio::test]
async fn the_server_only_adds_to_the_record() {
    let db = db();
    for sql in [
        "update game.match_inputs set at = 0",
        "update game.match_orders set at = 0",
        "update game.command_receipts set accepted = true",
        "delete from game.match_inputs",
        "delete from game.match_orders",
        "delete from game.command_receipts",
        "delete from game.matches",
        "delete from game.results",
        "delete from game.profiles",
    ] {
        assert_eq!(run(&db, sql).await, refused("42501"), "{sql}");
    }
}
