//! Against a real server: run through `scripts/with-postgres.sh`.
mod kit;

use game_server::db::{Db, SUPABASE_ROOT};
use game_server::router;
use tokio_postgres::{Config, NoTls, types::Type};

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("{name}: run through scripts/with-postgres.sh"))
}

fn pem(name: &str) -> Vec<u8> {
    std::fs::read(env(name)).unwrap()
}

/// The test server under another name: the name to check and the address to dial are two things.
fn config(host: &str) -> Config {
    let url: Config = env("TEST_DATABASE_URL").parse().unwrap();
    let mut c = Config::new();
    c.host(host).hostaddr([127, 0, 0, 1].into()).port(url.get_ports()[0]).dbname("postgres");
    c.user(url.get_user().unwrap()).password(url.get_password().unwrap());
    c
}

fn db() -> Db {
    Db::new(config("db.test"), &pem("TEST_CA")).unwrap()
}

/// Why no transaction begins.
async fn refusal(c: Config, root: &[u8]) -> game_server::db::DbError {
    Db::new(c, root).unwrap().begin().await.err().expect("must be refused")
}

async fn text(db: &Db, sql: &str) -> String {
    let mut tx = db.begin().await.unwrap();
    let v = tx.query(sql, &[]).await.unwrap()[0].get(0);
    tx.commit().await.unwrap();
    v
}

#[tokio::test]
async fn the_role_queries_over_tls() {
    let db = db();
    assert_eq!(text(&db, "select current_user::text").await, "game_server");
    assert_eq!(text(&db, "select version from pg_stat_ssl where pid = pg_backend_pid()").await, "TLSv1.3");
    for (name, limit) in [("lock_timeout", "5s"), ("statement_timeout", "10s"), ("idle_in_transaction_session_timeout", "10s")] {
        assert_eq!(text(&db, &format!("select current_setting('{name}')")).await, limit, "{name}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn health_answers_without_a_body() {
    let got = kit::ask(router(db()), &["/api/health"]).await;
    assert!(got[0].starts_with("HTTP/1.1 204") && got[0].ends_with("\r\n\r\n"), "{}", got[0]);
}

#[tokio::test]
async fn another_root_is_refused() {
    for root in [pem("TEST_OTHER_CA"), SUPABASE_ROOT.to_vec()] {
        assert_eq!(refusal(config("db.test"), &root).await.kind, "tls_unknown_issuer");
    }
}

#[tokio::test]
async fn another_host_name_is_refused() {
    assert_eq!(refusal(config("db.example"), &pem("TEST_CA")).await.kind, "tls_wrong_name");
}

#[tokio::test]
async fn a_server_without_tls_is_refused() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let server = async {
        let (mut s, _) = l.accept().await.unwrap();
        s.read_exact(&mut [0; 8]).await.unwrap(); // SSLRequest
        s.write_all(b"N").await.unwrap();
        let mut rest = Vec::new();
        s.read_to_end(&mut rest).await.unwrap();
        rest.len()
    };
    let client = refusal(format!("postgresql://u:p@127.0.0.1:{port}/x?sslmode=disable").parse().unwrap(), SUPABASE_ROOT);
    let both = async { tokio::join!(server, client).0 };
    let sent = tokio::time::timeout(std::time::Duration::from_secs(5), both).await.expect("no one connected");
    assert_eq!(sent, 0, "nothing may be sent in the clear");
}

#[tokio::test]
async fn a_wrong_password_is_refused_and_the_error_tells_no_value() {
    let mut c = config("db.test");
    c.password("hunter2");
    let e = refusal(c, &pem("TEST_CA")).await;
    assert_eq!((e.kind, e.sqlstate.as_deref()), ("refused", Some("28P01")));
    let said = format!("{e} {e:?}");
    for value in ["hunter2", "game_server", "db.test", "127.0.0.1"] {
        assert!(!said.contains(value), "{said}");
    }
}

#[tokio::test]
async fn a_dead_idle_connection_is_replaced_and_a_live_one_reused() {
    let db = db();
    let pid = "select pg_backend_pid()::text";
    let first = text(&db, pid).await;
    assert_eq!(text(&db, pid).await, first);
    text(&self::db(), &format!("select pg_terminate_backend({first})::text")).await;
    assert_ne!(text(&db, pid).await, first);
}

#[tokio::test]
async fn only_a_commit_keeps_and_the_role_has_the_rows_of_its_schema_only() {
    let (admin, c) = tokio_postgres::connect(&env("TEST_ADMIN_URL"), NoTls).await.unwrap();
    tokio::spawn(c);
    // As #104 will: the owner makes tables, with row level security and without a policy.
    let tables = "create schema outside; create table outside.other (x int);
        create table game.t (x int); alter table game.t enable row level security";
    admin.batch_execute(tables).await.unwrap();
    let db = db();
    let count = "select count(*)::text from game.t";

    let mut tx = db.begin().await.unwrap();
    tx.query("insert into game.t values ($1)", &[(&1i32, Type::INT4)]).await.unwrap();
    drop(tx);
    assert_eq!(text(&db, count).await, "0", "dropped");

    let mut tx = db.begin().await.unwrap();
    tx.query("insert into game.t values (1)", &[]).await.unwrap();
    assert_eq!(tx.query("select 1/0", &[]).await.err().unwrap().sqlstate.as_deref(), Some("22012"));
    assert_eq!(tx.commit().await.err().unwrap().kind, "aborted");
    assert_eq!(text(&db, count).await, "0", "failed");

    let mut tx = db.begin().await.unwrap();
    let brief = std::time::Duration::from_millis(50);
    let slow = "insert into game.t select 1 from pg_sleep(0.2)";
    assert!(tokio::time::timeout(brief, tx.query(slow, &[])).await.is_err());
    let next = tx.query("select 1", &[]).await;
    let end = tx.commit().await;
    assert_eq!(text(&db, count).await, "0", "given up");
    assert_eq!((next.err().unwrap().kind, end.err().unwrap().kind), ("aborted", "aborted"));

    let mut tx = db.begin().await.unwrap();
    tx.query("insert into game.t values (1)", &[]).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(text(&db, count).await, "1");

    for sql in [
        "select * from outside.other",
        "create table game.u (x int)",
        "create table public.u (x int)",
        "drop table game.t",
        "alter table game.t disable row level security",
        "create role r",
        "set role postgres",
    ] {
        let mut tx = db.begin().await.unwrap();
        assert_eq!(tx.query(sql, &[]).await.err().unwrap().sqlstate.as_deref(), Some("42501"), "{sql}");
    }
}

/// Stops before a login: there is no such user.
#[tokio::test]
#[ignore = "network"]
async fn the_real_pooler_passes_and_a_wrong_name_or_root_does_not() {
    let host = "aws-0-ap-northeast-2.pooler.supabase.com";
    let ip = std::net::ToSocketAddrs::to_socket_addrs(&(host, 6543)).unwrap().find(|a| a.is_ipv4()).unwrap().ip();
    let config = |name: &str| format!("host={name} hostaddr={ip} port=6543 user=nobody password=x dbname=postgres").parse().unwrap();
    let e = refusal(config(host), SUPABASE_ROOT).await;
    assert_eq!((e.kind, e.sqlstate.as_deref()), ("refused", Some("XX000")));
    assert_eq!(refusal(config("db.example"), SUPABASE_ROOT).await.kind, "tls_wrong_name");
    assert_eq!(refusal(config(host), &pem("TEST_CA")).await.kind, "tls_unknown_issuer");
}
