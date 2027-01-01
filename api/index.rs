//! The one Vercel function: every `/api/*` request comes here (`vercel.json`).
use game_server::{auth::Keys, config::Config, db, log, router};
use tower::ServiceBuilder;
use vercel_runtime::{Error, axum::VercelLayer};

/// The deployed server trusts an issuer over https only (ADR 0002, decision 2).
fn config(get: impl Fn(&str) -> Option<String>) -> Result<Config, &'static str> {
    let config = Config::read(get)?;
    if config.issuer.starts_with("https://") { Ok(config) } else { Err("SUPABASE_AUTH_ISSUER") }
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    log::hide_panics();
    let config = config(|name| std::env::var(name).ok()).map_err(|name| format!("bad or missing {name}"))?;
    let app = router(db::Db::new(config.database, db::SUPABASE_ROOT)?, Keys::new(config.issuer)?);
    vercel_runtime::run(ServiceBuilder::new().layer(VercelLayer::new()).service(app)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(issuer: &str) -> Result<Config, &'static str> {
        config(|name| Some(if name == "DATABASE_URL" { "postgresql://u:p@db.test:6543/postgres" } else { issuer }.into()))
    }

    #[test]
    fn an_issuer_without_https_stops_the_start() {
        assert!(with("https://x.supabase.co/auth/v1").is_ok());
        assert_eq!(with("http://127.0.0.1:54321/auth/v1").err(), Some("SUPABASE_AUTH_ISSUER"));
    }
}
