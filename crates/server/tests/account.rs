//! The account over the router, against a real database: run through `scripts/with-postgres.sh`.
#[path = "kit/call.rs"]
mod call;
#[path = "kit/issuer.rs"]
mod issuer;
#[path = "kit/pg.rs"]
mod pg;

use axum::Router;
use call::call;
use game_server::router;
use issuer::{Issuer, Signer};
use pg::{admin, db};
use serde_json::{Value, json};
use std::task::Poll;
use tokio_postgres::types::Type;
use uuid::Uuid;

/// The two tests that send many requests at once take turns: together they wait longer for a connection than `begin` allows.
static CROWD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct Site {
    app: Router,
    issuer: Issuer,
    key: Signer,
}

impl Site {
    async fn new() -> Site {
        let key = Signer::new("a");
        let issuer = Issuer::new(&[&key]).await;
        Site { app: router(db(), issuer.keys()), issuer, key }
    }

    fn token(&self, id: Uuid) -> String {
        self.key.sign(&self.issuer.claims(&id.to_string()))
    }

    async fn ask(&self, id: Uuid, method: &str, path: &str, body: Value) -> (u16, Value) {
        let body = if body.is_null() { String::new() } else { body.to_string() };
        let answer = call(&self.app, Some(&self.token(id)), method, path, &body).await;
        // The token has an e-mail in it. No answer does.
        assert!(!answer.1.to_string().contains('@'), "{method} {path}: {}", answer.1);
        answer
    }
}

fn new_id() -> Uuid {
    let mut b = [0; 16];
    aws_lc_rs::rand::fill(&mut b).unwrap();
    Uuid::from_bytes(b)
}

fn any_name() -> String {
    new_id().simple().to_string()[..12].into()
}

fn code(status: u16, code: &str) -> (u16, Value) {
    (status, json!({ "code": code }))
}

#[tokio::test]
async fn a_name_is_kept_and_belongs_to_one() {
    let (site, a, b) = (Site::new().await, new_id(), new_id());
    assert_eq!(site.ask(a, "GET", "/api/me", Value::Null).await, (200, json!({ "userId": a.to_string(), "displayName": null })));
    let name = any_name();
    let named = (200, json!({ "userId": a.to_string(), "displayName": name }));
    assert_eq!(site.ask(a, "PUT", "/api/me/name", json!({ "displayName": format!(" {name} ") })).await, named);
    assert_eq!(site.ask(a, "GET", "/api/me", Value::Null).await, named);
    assert_eq!(site.ask(a, "PUT", "/api/me/name", json!({ "displayName": name })).await, named);
    for taken in [name.to_uppercase(), "내장 AI".into(), "탈퇴한 사용자".into()] {
        assert_eq!(site.ask(b, "PUT", "/api/me/name", json!({ "displayName": taken })).await, code(409, "name_taken"));
    }
    assert_eq!(site.ask(b, "PUT", "/api/me/name", json!({ "displayName": "가" })).await, code(400, "name_invalid"));
    for bad in [json!({}), json!({ "displayName": 7 }), json!([]), Value::Null] {
        assert_eq!(site.ask(b, "PUT", "/api/me/name", bad).await, code(400, "invalid_request"));
    }
}

#[tokio::test]
async fn loadouts_are_checked_kept_and_counted() {
    let _turn = CROWD.lock().await;
    let (site, a, b) = (Site::new().await, new_id(), new_id());
    let line = |id: &str, n: i32| json!({ "typeId": id, "count": n });
    let ask = |name: &str, faction: &str, units: Value| json!({ "name": name, "faction": faction, "units": units });
    let (status, saved) = site.ask(a, "POST", "/api/loadouts", ask(" 기본 ", "rok", json!([line("rok-reg", 2)]))).await;
    assert_eq!((status, &saved["name"], &saved["units"]), (200, &json!("기본"), &json!([line("rok-reg", 2)])));
    assert_eq!(site.ask(a, "GET", "/api/loadouts", Value::Null).await, (200, json!([saved])));
    assert_eq!(site.ask(b, "GET", "/api/loadouts", Value::Null).await, (200, json!([])));
    let none = json!([]);
    let count = |n: Value| ask("a", "rok", json!([{ "typeId": "rok-reg", "count": n }]));
    for bad in [
        ask("", "rok", none.clone()),
        ask(&"가".repeat(31), "rok", none.clone()),
        ask("a\u{0}b", "rok", none.clone()),
        ask("a", "usa", none.clone()),
        ask("a", "rok", json!(vec![line("rok-reg", 1); 40])),
        count(json!(-1)),
        count(json!(256)),
        count(json!(1.5)),
        Value::Null,
    ] {
        assert_eq!(site.ask(a, "POST", "/api/loadouts", bad.clone()).await, code(400, "invalid_request"), "{bad}");
    }
    let other = site.ask(a, "POST", "/api/loadouts", ask("a", "rok", json!([line("kpa-reg", 1)]))).await;
    assert_eq!(other, (400, json!({ "code": "invalid_loadout", "detail": "unknown_unit" })));
    let big = ask(&"x".repeat(70_000), "rok", json!([]));
    assert_eq!(site.ask(a, "POST", "/api/loadouts", big).await, code(400, "invalid_request"));

    let path = format!("/api/loadouts/{}", saved["id"].as_str().unwrap());
    assert_eq!(site.ask(b, "DELETE", &path, Value::Null).await.0, 204);
    assert_eq!(site.ask(a, "GET", "/api/loadouts", Value::Null).await.1, json!([saved]));
    for path in [&path, &path, "/api/loadouts/none"] {
        assert_eq!(site.ask(a, "DELETE", path, Value::Null).await, (204, Value::Null));
    }
    // 60 at once: the count must hold between them too.
    let all = (0..60).map(|_| site.ask(a, "POST", "/api/loadouts", ask("a", "rok", json!([]))));
    let mut kept = 0;
    for r in futures(all).await {
        kept += (r.0 == 200) as usize;
        assert!(r.0 == 200 || r == code(400, "invalid_request"), "{r:?}");
    }
    assert_eq!(kept, 50);
}

/// All of them at the same time.
async fn futures<T>(all: impl Iterator<Item = impl Future<Output = T>>) -> Vec<T> {
    let mut all: Vec<_> = all.map(|f| (Box::pin(f), None)).collect();
    std::future::poll_fn(move |cx| {
        for (f, out) in &mut all {
            if out.is_none() && let Poll::Ready(v) = f.as_mut().poll(cx) {
                *out = Some(v);
            }
        }
        if all.iter().any(|x| x.1.is_none()) { Poll::Pending } else { Poll::Ready(all.iter_mut().filter_map(|x| x.1.take()).collect()) }
    })
    .await
}

fn empty() -> Value {
    json!({ "name": "a", "faction": "rok", "units": [] })
}

/// An unfinished solo match with one event.
async fn solo(who: Uuid) -> Uuid {
    let mut tx = db().begin().await.unwrap();
    let sql = "insert into game.matches (kind, map_id, season, credits, attacker_user_id, seed, rule_version, data_version, phase, speed, anchor_at)
        values ('solo', 'dabu', 'summer', 100, $1, 1, 'r', 'd', 'battle', 1, now()) returning id";
    let id: Uuid = tx.query(sql, &[(&who, Type::UUID)]).await.unwrap()[0].get(0);
    let sql = "insert into game.match_events (match_id, side, seq, at, event) values ($1, 'attacker', 0, 0, '{}')";
    tx.query(sql, &[(&id, Type::UUID)]).await.unwrap();
    tx.commit().await.unwrap();
    id
}

/// The row of a match and the number of its events.
async fn record(id: Uuid) -> (Value, i64) {
    let sql = "select to_jsonb(m), (select count(*) from game.match_events where match_id = m.id) from game.matches m where id = $1";
    let row = admin().await.query_one(sql, &[&id]).await.unwrap();
    (row.get(0), row.get(1))
}

/// What Auth keeps of someone: the account, and lines on what the user did and what an administrator did to the user.
async fn sign_up(id: Uuid, mail: &str) {
    let did = json!({ "actor_id": id.to_string(), "actor_username": mail });
    let done = json!({ "actor_id": Uuid::nil().to_string(), "traits": { "user_id": id.to_string(), "user_email": mail } });
    let sql = format!("insert into auth.users values ('{id}', '{mail}');
        insert into auth.identities values ('{id}', '{mail}');
        insert into auth.flow_state values (gen_random_uuid(), '{id}');
        insert into auth.audit_log_entries values (gen_random_uuid(), '{did}'), (gen_random_uuid(), '{done}')");
    admin().await.batch_execute(&sql).await.unwrap();
}

/// Where Auth keeps an e-mail.
const MAIL: [&str; 3] = ["auth.audit_log_entries", "auth.identities", "auth.users"];

/// The tables that still hold a text.
async fn holding(text: &str) -> Vec<String> {
    let admin = admin().await;
    let list = "select oid::regclass::text from pg_class
        where relkind = 'r' and relnamespace in ('game'::regnamespace, 'auth'::regnamespace) order by 1";
    let mut found = vec![];
    for t in admin.query(list, &[]).await.unwrap() {
        let t: String = t.get(0);
        let sql = format!("select from {t} t where strpos(t::text, $1) > 0");
        if !admin.query(&sql, &[&text]).await.unwrap().is_empty() {
            found.push(t);
        }
    }
    found
}

#[tokio::test]
async fn a_withdrawal_leaves_a_row_without_a_name_and_nothing_of_the_mail() {
    let (site, a, b) = (Site::new().await, new_id(), new_id());
    let (mail, theirs) = (format!("{a}@example.com"), format!("{b}@example.com"));
    sign_up(a, &mail).await;
    sign_up(b, &theirs).await;
    let name = any_name();
    assert_eq!(site.ask(a, "PUT", "/api/me/name", json!({ "displayName": name })).await.0, 200);
    assert_eq!(site.ask(a, "POST", "/api/loadouts", empty()).await.0, 200);
    let fought = solo(a).await;
    let sql = format!("update game.matches set phase = 'ended', ended_at = now(), end_reason = 'resign', end_side = 'attacker',
        end_minute = 0, end_hash = 'x' where id = '{fought}'");
    admin().await.batch_execute(&sql).await.unwrap();
    let kept = record(fought).await;
    let id = solo(a).await;
    assert_eq!(holding(&mail).await, MAIL);
    assert_eq!(site.ask(a, "DELETE", "/api/me", Value::Null).await, (204, Value::Null));
    assert_eq!(holding(&mail).await, [""; 0]);
    assert_eq!(holding(&a.to_string()).await, ["game.matches", "game.profiles"]);
    assert_eq!(holding(&theirs).await, MAIL);
    assert_eq!(record(fought).await, kept);
    let (row, events) = record(id).await;
    assert_eq!((&row["phase"], &row["end_reason"], events), (&json!("ended"), &json!("void"), 0));
    // The old token, which is good for another hour, opens nothing, and the name is free again.
    for (method, path, body) in [
        ("GET", "/api/me", Value::Null),
        ("DELETE", "/api/me", Value::Null),
        ("PUT", "/api/me/name", json!({ "displayName": name })),
        ("GET", "/api/loadouts", Value::Null),
        ("POST", "/api/loadouts", empty()),
        ("DELETE", "/api/loadouts/x", Value::Null),
    ] {
        assert_eq!(site.ask(a, method, path, body).await, code(401, "unauthenticated"), "{method} {path}");
    }
    assert_eq!(site.ask(b, "PUT", "/api/me/name", json!({ "displayName": name })).await.0, 200);
}

#[tokio::test]
async fn someone_without_a_name_withdraws_too() {
    let (site, a) = (Site::new().await, new_id());
    sign_up(a, "x@example.com").await;
    assert_eq!(site.ask(a, "DELETE", "/api/me", Value::Null).await.0, 204);
    assert_eq!(site.ask(a, "GET", "/api/me", Value::Null).await, code(401, "unauthenticated"));
}

#[tokio::test]
async fn an_account_is_deleted_for_someone_who_withdrew_only() {
    let (site, a) = (Site::new().await, new_id());
    sign_up(a, &format!("{a}@example.com")).await;
    for named in [false, true] {
        if named {
            assert_eq!(site.ask(a, "PUT", "/api/me/name", json!({ "displayName": any_name() })).await.0, 200);
        }
        for (sql, code) in [(format!("select game.delete_account('{a}')"), "23514"), ("select from auth.users".into(), "42501")] {
            let e = db().begin().await.unwrap().query(&sql, &[]).await.unwrap_err();
            assert_eq!(e.sqlstate.as_deref(), Some(code), "{sql}");
        }
    }
    assert_eq!(holding(&format!("{a}@example.com")).await, MAIL);
}

#[tokio::test(flavor = "multi_thread")]
async fn what_runs_next_to_a_withdrawal_leaves_nothing_behind() {
    let _turn = CROWD.lock().await;
    let rounds = async || {
        let (site, admin) = (Site::new().await, admin().await);
        for _ in 0..5 {
            let a = new_id();
            sign_up(a, "y@example.com").await;
            let all = (0..12).map(async |i| match i % 3 {
                0 => site.ask(a, "DELETE", "/api/me", Value::Null).await,
                1 => site.ask(a, "PUT", "/api/me/name", json!({ "displayName": any_name() })).await,
                _ => site.ask(a, "POST", "/api/loadouts", empty()).await,
            });
            for (status, _) in futures(all).await {
                assert!([200, 204, 401].contains(&status), "{status}");
            }
            let sql = "select display_name is null and withdrawn_at is not null,
                (select count(*) from game.loadouts where user_id = $1) from game.profiles where user_id = $1";
            let row = admin.query_one(sql, &[&a]).await.unwrap();
            assert_eq!((row.get(0), row.get(1)), (true, 0i64));
        }
    };
    let all: Vec<_> = (0..3).map(|_| tokio::spawn(rounds())).collect();
    for one in all {
        one.await.unwrap();
    }
}
