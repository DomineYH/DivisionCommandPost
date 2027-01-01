//! The server that `scripts/with-postgres.sh` runs.
#![allow(dead_code)]
use game_server::db::Db;
use tokio_postgres::{Client, Config, NoTls};

pub fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("{name}: run through scripts/with-postgres.sh"))
}

pub fn pem(name: &str) -> Vec<u8> {
    std::fs::read(env(name)).unwrap()
}

/// What the connections of a test program are called.
pub fn name(program: u32) -> String {
    format!("test-{program}")
}

/// The test server under another name: the name to check and the address to dial are two things.
pub fn config(host: &str) -> Config {
    let url: Config = env("TEST_DATABASE_URL").parse().unwrap();
    let mut c = Config::new();
    c.host(host).hostaddr([127, 0, 0, 1].into()).port(url.get_ports()[0]).dbname("postgres");
    c.application_name(name(std::process::id()));
    c.user(url.get_user().unwrap()).password(url.get_password().unwrap());
    c
}

pub fn db() -> Db {
    Db::new(config("db.test"), &pem("TEST_CA")).unwrap()
}

pub async fn admin() -> Client {
    let (admin, c) = tokio_postgres::connect(&env("TEST_ADMIN_URL"), NoTls).await.unwrap();
    tokio::spawn(c);
    admin
}
