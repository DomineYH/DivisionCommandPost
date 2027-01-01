//! Who asks. The one way from a request to a `User` and a transaction (ADR 0002, decision 2).
use crate::db::Tx;
use crate::store::User;
use crate::{App, INVALID, Refusal, UNAUTHENTICATED, UNAVAILABLE, log};
use axum::body::Bytes;
use axum::extract::{FromRequest, Request};
use axum::http::{StatusCode, Uri, header::AUTHORIZATION};
use http_body_util::{BodyExt, Empty, Limited};
use hyper_rustls::{HttpsConnector, HttpsConnectorBuilder};
use hyper_util::client::legacy::{Client, connect::HttpConnector};
use hyper_util::rt::TokioExecutor;
use jsonwebtoken::jwk::{AlgorithmParameters, Jwk};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use serde::de::DeserializeOwned;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime};
use uuid::Uuid;

/// A request of a signed-in user. The token is checked and the body read before the database is asked anything, and
/// someone who has withdrawn is told what a stranger is told. Nothing is kept without `tx.commit()`.
pub struct Asked<B = ()> {
    pub user: User,
    pub tx: Tx,
    pub body: B,
}

impl<B: DeserializeOwned + Send> FromRequest<Arc<App>> for Asked<B> {
    type Rejection = Refusal;

    async fn from_request(req: Request, app: &Arc<App>) -> Result<Self, Refusal> {
        let token = req.headers().get(AUTHORIZATION).and_then(|v| v.to_str().ok()?.strip_prefix("Bearer "));
        let token = token.ok_or(UNAUTHENTICATED)?.to_owned();
        let id = app.keys.user(&token).await?;
        let bytes = Bytes::from_request(req, app).await.map_err(|_| INVALID)?;
        // No body reads as `null`, which is what `()` takes.
        let body = serde_json::from_slice(if bytes.is_empty() { b"null" } else { &bytes }).map_err(|_| INVALID)?;
        let mut tx = app.db.begin().await?;
        let user = User::enter(&mut tx, id).await?.ok_or(UNAUTHENTICATED)?;
        Ok(Asked { user, tx, body })
    }
}

/// The public keys of the one issuer, from its own address only.
pub struct Keys {
    issuer: String,
    uri: Uri,
    client: Client<HttpsConnector<HttpConnector>, Empty<Bytes>>,
    held: RwLock<Held>,
    fetching: tokio::sync::Mutex<()>,
}

#[derive(Default)]
struct Held {
    keys: HashMap<String, (DecodingKey, Algorithm)>,
    /// When `keys` came, and when they were last asked for. Wall time: the other clock may stop while the instance sleeps.
    got: Option<SystemTime>,
    tried: Option<SystemTime>,
    failed: bool,
}

const KEEP: Duration = Duration::from_secs(600);
const UNKNOWN_KID_EVERY: Duration = Duration::from_secs(60);
const RETRY_EVERY: Duration = Duration::from_secs(1);
const WAIT: Duration = Duration::from_secs(3);
const MOST: usize = 64 * 1024;

fn younger(t: Option<SystemTime>, than: Duration) -> bool {
    t.and_then(|t| t.elapsed().ok()).is_some_and(|age| age < than)
}

impl Held {
    /// `None` if the issuer has to be asked first.
    fn answer(&self, kid: &str) -> Option<Result<(DecodingKey, Algorithm), Refusal>> {
        let fresh = younger(self.got, KEEP);
        if fresh && let Some(key) = self.keys.get(kid) {
            return Some(Ok(key.clone()));
        }
        // Without keys nobody can be told apart: that is our failure, not the user's.
        let no = if self.failed { UNAVAILABLE } else { UNAUTHENTICATED };
        younger(self.tried, if fresh { UNKNOWN_KID_EVERY } else { RETRY_EVERY }).then_some(Err(no))
    }
}

#[derive(serde::Deserialize)]
struct Claims {
    sub: String,
}

impl Keys {
    /// `issuer` as the tokens name it, without a slash at the end.
    pub fn new(issuer: String) -> Result<Keys, &'static str> {
        let uri = format!("{issuer}/.well-known/jwks.json").parse().map_err(|_| "SUPABASE_AUTH_ISSUER")?;
        let provider = rustls::crypto::aws_lc_rs::default_provider();
        let https = HttpsConnectorBuilder::new().with_provider_and_webpki_roots(provider).map_err(|_| "tls")?;
        // A kept connection would be dead after the instance has slept. This client follows no redirect.
        let client = Client::builder(TokioExecutor::new()).pool_max_idle_per_host(0).build(https.https_or_http().enable_http1().build());
        Ok(Keys { issuer, uri, client, held: Default::default(), fetching: Default::default() })
    }

    /// The user of a token. Which claim is wrong is not told.
    async fn user(&self, token: &str) -> Result<Uuid, Refusal> {
        let kid = decode_header(token).ok().and_then(|h| h.kid).ok_or(UNAUTHENTICATED)?;
        let (key, algorithm) = self.key(&kid).await?;
        // The algorithm of the key, never the one that the token asks for.
        let mut rules = Validation::new(algorithm);
        rules.leeway = 0;
        rules.set_issuer(&[&self.issuer]);
        rules.set_audience(&["authenticated"]);
        rules.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
        let claims = decode::<Claims>(token, &key, &rules).map_err(|_| UNAUTHENTICATED)?.claims;
        claims.sub.parse().map_err(|_| UNAUTHENTICATED)
    }

    async fn key(&self, kid: &str) -> Result<(DecodingKey, Algorithm), Refusal> {
        let answer = || self.held.read().unwrap().answer(kid);
        if let Some(known) = answer() {
            return known;
        }
        // One asks, the others wait for what it brings.
        let _one = self.fetching.lock().await;
        if let Some(known) = answer() {
            return known;
        }
        let got = tokio::time::timeout(WAIT, self.fetch()).await.unwrap_or(Err("timeout"));
        let failure = got.as_ref().err().copied();
        let answer = {
            let mut held = self.held.write().unwrap();
            held.tried = Some(SystemTime::now());
            held.failed = failure.is_some();
            if let Ok(keys) = got {
                (held.keys, held.got) = (keys, held.tried);
            }
            held.answer(kid).unwrap_or(Err(UNAVAILABLE))
        };
        // After the lock: a panic while writing would poison it for every request to come.
        if let Some(kind) = failure {
            log::line(serde_json::json!({ "jwks": kind }));
        }
        answer
    }

    async fn fetch(&self) -> Result<HashMap<String, (DecodingKey, Algorithm)>, &'static str> {
        let r = self.client.get(self.uri.clone()).await.map_err(|_| "connection")?;
        if r.status() != StatusCode::OK {
            return Err("status");
        }
        let body = Limited::new(r.into_body(), MOST).collect().await.map_err(|_| "body")?.to_bytes();
        let set: serde_json::Value = serde_json::from_slice(&body).map_err(|_| "json")?;
        // A key of a kind that this library does not know spoils itself only.
        let usable = |k: &serde_json::Value| {
            let jwk: Jwk = serde_json::from_value(k.clone()).ok()?;
            let algorithm = match jwk.algorithm {
                AlgorithmParameters::EllipticCurve(_) => Algorithm::ES256,
                AlgorithmParameters::RSA(_) => Algorithm::RS256,
                _ => return None,
            };
            Some((jwk.common.key_id.clone()?, (DecodingKey::from_jwk(&jwk).ok()?, algorithm)))
        };
        Ok(set["keys"].as_array().ok_or("json")?.iter().filter_map(usable).collect())
    }
}
