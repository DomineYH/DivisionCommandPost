//! What the environment gives. An error names the variable, never its value.
pub struct Config {
    /// The one issuer whose tokens are taken.
    pub issuer: String,
    pub database: tokio_postgres::Config,
}

impl Config {
    pub fn read(get: impl Fn(&str) -> Option<String>) -> Result<Config, &'static str> {
        let issuer = get("SUPABASE_AUTH_ISSUER").filter(|s| !s.is_empty()).ok_or("SUPABASE_AUTH_ISSUER")?;
        let database = get("DATABASE_URL").and_then(|s| s.parse::<tokio_postgres::Config>().ok());
        // An empty text parses, to a configuration without a host.
        let database = database.filter(|c| !c.get_hosts().is_empty()).ok_or("DATABASE_URL")?;
        Ok(Config { issuer, database })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(issuer: Option<&str>, database: Option<&str>) -> Result<Config, &'static str> {
        Config::read(|name| if name == "DATABASE_URL" { database } else { issuer }.map(Into::into))
    }

    #[test]
    fn both_variables_are_needed_and_an_error_only_names_one() {
        let (issuer, database) = (Some("https://x.test/auth/v1"), Some("postgresql://u:hunter2@db.test:6543/postgres"));
        let got = read(issuer, database).ok().unwrap();
        assert_eq!(got.issuer, "https://x.test/auth/v1");
        assert_eq!(got.database.get_ports(), [6543]);
        for bad in [None, Some("")] {
            assert_eq!(read(bad, database).err(), Some("SUPABASE_AUTH_ISSUER"));
            assert_eq!(read(issuer, bad).err(), Some("DATABASE_URL"));
        }
        assert_eq!(read(issuer, Some("postgresql://u:hunter2@db.test:port/x")).err(), Some("DATABASE_URL"));
    }
}
