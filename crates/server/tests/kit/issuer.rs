//! An issuer of tokens on this machine.
#![allow(dead_code)]
use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use axum::http::StatusCode;
use axum::{Router, routing::get};
use game_server::auth::Keys;
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

pub struct Issuer {
    pub url: String,
    pub said: Arc<Mutex<Said>>,
}

pub struct Said {
    pub asked: usize,
    pub status: u16,
    pub body: String,
    pub wait: Duration,
}

pub struct Signer {
    kid: String,
    key: EncodingKey,
    pub jwk: Value,
}

fn b64(b: &[u8]) -> String {
    use base64::prelude::*;
    BASE64_URL_SAFE_NO_PAD.encode(b)
}

impl Signer {
    pub fn new(kid: &str) -> Signer {
        let pair = EcdsaKeyPair::generate(&ECDSA_P256_SHA256_FIXED_SIGNING).unwrap();
        let point = pair.public_key().as_ref();
        let (x, y) = (b64(&point[1..33]), b64(&point[33..]));
        let jwk = json!({ "kty": "EC", "crv": "P-256", "alg": "ES256", "use": "sig", "kid": kid, "x": x, "y": y });
        Signer { kid: kid.into(), key: EncodingKey::from_ec_der(pair.to_pkcs8v1().unwrap().as_ref()), jwk }
    }

    pub fn sign(&self, claims: &Value) -> String {
        let header = Header { kid: Some(self.kid.clone()), ..Header::new(Algorithm::ES256) };
        encode(&header, claims, &self.key).unwrap()
    }
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_secs()
}

impl Issuer {
    pub async fn new(keys: &[&Signer]) -> Issuer {
        let said = Said { asked: 0, status: 200, body: Issuer::set(keys), wait: Duration::ZERO };
        let said = Arc::new(Mutex::new(said));
        let answer = said.clone();
        let app = Router::new().route("/auth/v1/.well-known/jwks.json", get(async move || {
            let (status, body, wait) = {
                let mut s = answer.lock().unwrap();
                s.asked += 1;
                (s.status, s.body.clone(), s.wait)
            };
            tokio::time::sleep(wait).await;
            (StatusCode::from_u16(status).unwrap(), [("location", "/auth/v1/elsewhere")], body)
        })).route("/auth/v1/elsewhere", get(async || "{\"keys\":[]}"));
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/auth/v1", l.local_addr().unwrap());
        tokio::spawn(async { axum::serve(l, app).await });
        Issuer { url, said }
    }

    pub fn says(&self, status: u16, body: String) {
        let mut said = self.said.lock().unwrap();
        (said.status, said.body) = (status, body);
    }

    pub fn set(keys: &[&Signer]) -> String {
        json!({ "keys": keys.iter().map(|k| &k.jwk).collect::<Vec<_>>() }).to_string()
    }

    pub fn keys(&self) -> Keys {
        Keys::new(self.url.clone()).unwrap()
    }

    pub fn claims(&self, user: &str) -> Value {
        json!({ "iss": self.url, "aud": "authenticated", "sub": user, "exp": now() + 3600, "email": "hong@example.com" })
    }

    pub fn asked(&self) -> usize {
        self.said.lock().unwrap().asked
    }
}
