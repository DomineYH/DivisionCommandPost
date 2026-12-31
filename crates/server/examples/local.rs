//! The router as an ordinary program, for the tests against a local Supabase (ADR 0002, decision 8).
use game_server::{auth::Keys, config::Config, db::Db, log, router};

#[tokio::main]
async fn main() {
    log::hide_panics();
    let env = |name: &str| std::env::var(name).ok();
    let config = Config::read(env).unwrap();
    // Never next to a deployed project.
    let issuer: axum::http::Uri = config.issuer.parse().expect("SUPABASE_AUTH_ISSUER");
    assert!(issuer.host() == Some("127.0.0.1"), "SUPABASE_AUTH_ISSUER");
    let dialled = config.database.get_hostaddrs();
    assert!(!dialled.is_empty() && dialled.iter().all(|ip| ip.is_loopback()), "DATABASE_URL");
    let root = std::fs::read(env("DATABASE_CA").expect("DATABASE_CA")).unwrap();
    let app = router(Db::new(config.database, &root).unwrap(), Keys::new(config.issuer).unwrap());
    let l = tokio::net::TcpListener::bind(("127.0.0.1", 3101)).await.unwrap();
    axum::serve(l, app).await.unwrap();
}
