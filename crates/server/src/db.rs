//! Postgres through the transaction-mode pooler. The only way in is a transaction.
use crate::log;
use rustls::pki_types::{CertificateDer, pem::PemObject};
use rustls::{CertificateError, ClientConfig, RootCertStore};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio::time::timeout;
use tokio_postgres::config::SslMode;
use tokio_postgres::types::{ToSql, Type};
use tokio_postgres::{Client, Row};
use tokio_postgres_rustls::MakeRustlsConnect;

/// `Supabase Root 2021 CA`, the root of the poolers. A public certificate, good until 2031-04-26.
pub const SUPABASE_ROOT: &[u8] = include_bytes!("../certs/supabase-root-2021.crt");
/// Connections of one function instance. They open on demand only.
const CONNECTIONS: usize = 4;
const WAIT: Duration = Duration::from_secs(5);
const BEGIN: &str = "begin; set local lock_timeout = '5s'; set local statement_timeout = '10s'";

#[derive(Debug)]
pub struct DbError {
    pub kind: &'static str,
    pub sqlstate: Option<String>,
}

pub(crate) fn kind(kind: &'static str) -> DbError {
    DbError { kind, sqlstate: None }
}

impl std::fmt::Display for DbError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.kind)
    }
}

impl std::error::Error for DbError {}

/// Keeps the kind and the SQLSTATE. The text of the error may hold values.
impl From<tokio_postgres::Error> for DbError {
    fn from(e: tokio_postgres::Error) -> Self {
        let sqlstate = e.code().map(|c| c.code().to_owned());
        let mut at: Option<&(dyn std::error::Error + 'static)> = std::error::Error::source(&e);
        while let Some(s) = at {
            let inner = s.downcast_ref::<std::io::Error>().and_then(|io| io.get_ref());
            let tls = s.downcast_ref().or_else(|| inner.and_then(|i| i.downcast_ref::<rustls::Error>()));
            if let Some(e) = tls {
                return kind(match e {
                    rustls::Error::InvalidCertificate(CertificateError::UnknownIssuer) => "tls_unknown_issuer",
                    rustls::Error::InvalidCertificate(
                        CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. },
                    ) => "tls_wrong_name",
                    _ => "tls",
                });
            }
            at = s.source();
        }
        DbError { kind: if sqlstate.is_some() { "refused" } else { "connection" }, sqlstate }
    }
}

pub struct Db {
    config: tokio_postgres::Config,
    tls: MakeRustlsConnect,
    idle: Arc<Mutex<Vec<Client>>>,
    slots: Arc<Semaphore>,
}

impl Db {
    /// Trusts the one certificate in `root` and checks the host name. Never speaks without TLS, whatever the URL says.
    pub fn new(mut config: tokio_postgres::Config, root: &[u8]) -> Result<Db, DbError> {
        config.ssl_mode(SslMode::Require).connect_timeout(WAIT);
        let mut roots = RootCertStore::empty();
        roots.add(CertificateDer::from_pem_slice(root).map_err(|_| kind("root"))?).map_err(|_| kind("root"))?;
        let tls = ClientConfig::builder_with_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider()))
            .with_safe_default_protocol_versions()
            .map_err(|_| kind("tls"))?
            .with_root_certificates(roots)
            .with_no_client_auth();
        let slots = Arc::new(Semaphore::new(CONNECTIONS));
        Ok(Db { config, tls: MakeRustlsConnect::new(tls), idle: Default::default(), slots })
    }

    pub async fn begin(&self) -> Result<Tx, DbError> {
        timed(self.open()).await
    }

    async fn open(&self) -> Result<Tx, DbError> {
        let slot = timeout(WAIT, self.slots.clone().acquire_owned()).await.map_err(|_| kind("busy"))?;
        let slot = slot.expect("the semaphore is never closed");
        let tx = |client| Tx { client: Some(client), failed: false, idle: self.idle.clone(), _slot: slot };
        // A connection that slept with the instance may be dead without knowing. Nothing has run yet, so a new one is safe.
        let old = self.idle.lock().unwrap().pop();
        if let Some(client) = old
            && let Ok(Ok(())) = timeout(Duration::from_secs(1), client.batch_execute(BEGIN)).await
        {
            return Ok(tx(client));
        }
        let connect = async {
            let (client, connection) = self.config.connect(self.tls.clone()).await?;
            tokio::spawn(async move { drop(connection.await) });
            client.batch_execute(BEGIN).await?;
            Ok(client)
        };
        timeout(WAIT, connect).await.map_err(|_| kind("timeout"))?.map(tx)
    }
}

/// Adds the wait to the line of the request.
async fn timed<T>(call: impl Future<Output = T>) -> T {
    let start = Instant::now();
    let answer = call.await;
    log::db(start.elapsed());
    answer
}

/// Dropping it without `commit` closes the connection, and the server rolls back.
pub struct Tx {
    client: Option<Client>,
    /// A statement failed, or was given up before its answer. Nothing more is taken then.
    failed: bool,
    idle: Arc<Mutex<Vec<Client>>>,
    _slot: OwnedSemaphorePermit,
}

impl Tx {
    /// Without a named statement, which the pooler would lose.
    pub async fn query(&mut self, sql: &str, params: &[(&(dyn ToSql + Sync), Type)]) -> Result<Vec<Row>, DbError> {
        if self.failed {
            return Err(kind("aborted"));
        }
        self.failed = true;
        let rows = timed(self.client.as_ref().unwrap().query_typed(sql, params)).await?;
        self.failed = false;
        Ok(rows)
    }

    pub async fn commit(mut self) -> Result<(), DbError> {
        // After a failed statement Postgres answers COMMIT with a silent ROLLBACK.
        if self.failed {
            return Err(kind("aborted"));
        }
        let client = self.client.take().unwrap();
        timed(client.batch_execute("commit")).await?;
        self.idle.lock().unwrap().push(client);
        Ok(())
    }
}
