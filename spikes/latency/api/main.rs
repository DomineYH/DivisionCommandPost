// 버리는 프로토타입(이슈 #6): 웹 브라우저 역사·군사 교육 게임의 '요청 시 따라잡기' 왕복 지연 측정.
// GET /ping            빈 요청 (DB 없음)
// GET /cmd?game=N&lock=row|advisory
//                      한 트랜잭션: 스냅샷 읽기(잠금) → 명령 적용 → 쓰기 → 커밋, 단계별 서버 측 시간(ms)
use axum::{
    Json, Router,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    routing::get,
};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{CryptoProvider, verify_tls12_signature, verify_tls13_signature};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;
use tokio_postgres::{Client, types::Type};
use tower::ServiceBuilder;
use vercel_runtime::{Error, axum::VercelLayer};

struct App {
    boot: Instant,
    hits: AtomicU64,
    id: String,
    db: Mutex<Option<Client>>,
}

fn ms(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1000.0
}

fn e500<E: std::fmt::Display>(e: E) -> (StatusCode, String) {
    (StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
}

// ponytail: libpq sslmode=require와 같이 암호화만 하고 인증서는 검증하지 않는다.
// Supabase 풀러의 중간 CA 인증서에 X.509 확장이 없어 webpki가 체인을 거부하기 때문. 제품 코드에서는 루트 CA 고정 등으로 바꿀 것.
#[derive(Debug)]
struct NoVerify(Arc<CryptoProvider>);

impl ServerCertVerifier for NoVerify {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        m: &[u8],
        c: &CertificateDer<'_>,
        d: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls12_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn verify_tls13_signature(
        &self,
        m: &[u8],
        c: &CertificateDer<'_>,
        d: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

async fn connect() -> Result<Client, (StatusCode, String)> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let cfg = rustls::ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .map_err(e500)?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(NoVerify(provider)))
        .with_no_client_auth();
    let url = std::env::var("DATABASE_URL").map_err(e500)?;
    let (client, conn) = tokio_postgres::connect(&url, tokio_postgres_rustls::MakeRustlsConnect::new(cfg))
        .await
        .map_err(e500)?;
    tokio::spawn(async move {
        let _ = conn.await;
    });
    Ok(client)
}

async fn ping(State(app): State<Arc<App>>) -> Json<Value> {
    let n = app.hits.fetch_add(1, Ordering::Relaxed);
    Json(json!({ "instance": app.id, "cold": n == 0, "hit": n, "uptime_ms": ms(app.boot) }))
}

#[derive(Deserialize)]
struct Cmd {
    game: i32,
    lock: Option<String>,
}

async fn cmd(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Query(q): Query<Cmd>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let token = std::env::var("SPIKE_TOKEN").map_err(e500)?;
    if headers.get("x-spike-token").and_then(|v| v.to_str().ok()) != Some(token.as_str()) {
        return Err((StatusCode::UNAUTHORIZED, "token".into()));
    }
    let n = app.hits.fetch_add(1, Ordering::Relaxed);
    let t0 = Instant::now();
    let mut guard = app.db.lock().await;
    let mut connect_ms = None;
    if guard.as_ref().is_none_or(|c| c.is_closed()) {
        let t = Instant::now();
        *guard = Some(connect().await?);
        connect_ms = Some(ms(t));
    }
    let client = guard.as_mut().unwrap();

    let t = Instant::now();
    let tx = client.transaction().await.map_err(e500)?;
    let begin_ms = ms(t);

    let t = Instant::now();
    let advisory = q.lock.as_deref() == Some("advisory");
    let sql = if advisory {
        tx.query_typed("select pg_advisory_xact_lock($1)", &[(&(q.game as i64), Type::INT8)])
            .await
            .map_err(e500)?;
        "select version, state, pg_column_size(state)::int4 from snapshots where id = $1"
    } else {
        "select version, state, pg_column_size(state)::int4 from snapshots where id = $1 for update"
    };
    let lock_ms = ms(t);
    let t = Instant::now();
    let row = tx.query_typed(sql, &[(&q.game, Type::INT4)]).await.map_err(e500)?;
    let row = row.first().ok_or((StatusCode::NOT_FOUND, "game".into()))?;
    let version: i64 = row.get(0);
    let mut state: Value = row.get(1);
    let stored_bytes: i32 = row.get(2);
    let read_ms = ms(t);

    // 명령 적용: 부대 하나를 옮기고 턴을 넘긴다 (게임 규칙 대역)
    let t = Instant::now();
    let units = state["units"].as_array_mut().ok_or(e500("units"))?;
    let i = (version as usize) % units.len();
    units[i]["q"] = json!((units[i]["q"].as_i64().unwrap_or(0) + 1) % 60);
    units[i]["st"] = json!("move");
    state["meta"]["turn"] = json!(state["meta"]["turn"].as_i64().unwrap_or(0) + 1);
    let apply_ms = ms(t);

    let t = Instant::now();
    tx.query_typed(
        "update snapshots set version = $2, state = $3 where id = $1",
        &[(&q.game, Type::INT4), (&(version + 1), Type::INT8), (&state, Type::JSONB)],
    )
    .await
    .map_err(e500)?;
    let write_ms = ms(t);

    let t = Instant::now();
    tx.commit().await.map_err(e500)?;
    let commit_ms = ms(t);
    let total_ms = ms(t0);

    let json_bytes = serde_json::to_vec(&state).map_err(e500)?.len();
    Ok(Json(json!({
        "instance": app.id, "cold": n == 0, "hit": n, "lock": if advisory { "advisory" } else { "row" },
        "version": version + 1, "json_bytes": json_bytes, "stored_bytes": stored_bytes,
        "ms": { "connect": connect_ms, "begin": begin_ms, "lock": lock_ms, "read": read_ms,
                "apply": apply_ms, "write": write_ms, "commit": commit_ms, "total": total_ms }
    })))
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let app = Arc::new(App {
        boot: Instant::now(),
        hits: AtomicU64::new(0),
        id: format!("{:x}-{}", nanos, std::process::id()),
        db: Mutex::new(None),
    });
    let router = Router::new()
        .route("/ping", get(ping))
        .route("/cmd", get(cmd))
        .with_state(app);
    let svc = ServiceBuilder::new().layer(VercelLayer::new()).service(router);
    vercel_runtime::run(svc).await
}
