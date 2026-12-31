//! A solo match over the API. `advance` is the only way to a match: it locks the row, brings the match up to now, lets the
//! request act and saves (ADR 0002, 4.2).
use crate::auth::Asked;
use crate::db::{DbError, Tx, kind};
use crate::game::{Deploy, Game, Loadout, PHASES, phase_name};
use crate::store::{Match, User};
use crate::{FORBIDDEN, INVALID, Refusal, UNAUTHENTICATED, log};
use axum::Json;
use axum::extract::Path;
use axum::http::StatusCode;
use rules_core::types::Side;
use rules_json::live::Live;
use rules_json::names::{find, parse_side, side_name};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Instant;
use tokio_postgres::Row;
use tokio_postgres::types::Type;
use uuid::Uuid;

const MATCH_NOT_FOUND: Refusal = Refusal(StatusCode::NOT_FOUND, "match_not_found", None);
/// A saved state is about 11 KB.
const STATE_MOST: usize = 1 << 20;

/// `RoomSettings` without the two that a solo match has no choice in.
#[derive(Deserialize)]
pub struct Settings {
    #[serde(rename = "mapId")]
    map: String,
    season: String,
    speed: i32,
    credits: i32,
    sides: String,
}

impl Settings {
    fn check(&self) -> Result<(), Refusal> {
        let ok = rules_replay::MAPS.iter().any(|m| m.0 == self.map)
            && ["spring", "summer", "autumn", "winter"].contains(&self.season.as_str())
            && [1, 2, 5, 10].contains(&self.speed)
            && [80, 100, 130].contains(&self.credits)
            && ["host_attacker", "host_defender", "random"].contains(&self.sides.as_str());
        if ok { Ok(()) } else { Err(INVALID) }
    }
}

/// `SyncRequest`.
#[derive(Deserialize, Default)]
pub struct Sync {
    #[serde(default)]
    since: Cursor,
}

/// `EventCursor`: digits only.
#[derive(Deserialize, Default)]
#[serde(try_from = "String")]
struct Cursor(i32);

impl TryFrom<String> for Cursor {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Cursor, &'static str> {
        let digits = text.bytes().all(|b| b.is_ascii_digit());
        text.parse().ok().filter(|_| digits).map(Cursor).ok_or("cursor")
    }
}

/// Goes on with the user's unfinished match if there is one, whatever is asked for.
pub async fn create(Asked { user, mut tx, body }: Asked<Settings>) -> Result<Json<Value>, Refusal> {
    if !user.lock(&mut tx).await? {
        return Err(UNAUTHENTICATED);
    }
    if user.session(&mut tx).await?["displayName"].is_null() {
        return Err(FORBIDDEN);
    }
    body.check()?;
    if let Some(id) = user.unfinished_solo(&mut tx).await?
        && advance(&mut tx, user, id, i32::MAX, |g| Ok(g.end.is_none())).await??
    {
        tx.commit().await?;
        return Ok(Json(json!({ "matchId": id.to_string(), "resumed": true })));
    }
    let id = user.create_solo(&mut tx, [&body.map, &body.season, &body.sides], body.credits, body.speed).await?;
    tx.commit().await?;
    Ok(Json(json!({ "matchId": id.to_string(), "resumed": false })))
}

pub async fn loadout(id: Path<String>, Asked { user, tx, body }: Asked<Loadout>) -> Result<StatusCode, Refusal> {
    answer(tx, user, id, i32::MAX, move |g| g.loadout(body)).await.map(|()| StatusCode::NO_CONTENT)
}

pub async fn deploy(id: Path<String>, Asked { user, tx, body }: Asked<Deploy>) -> Result<StatusCode, Refusal> {
    answer(tx, user, id, i32::MAX, move |g| g.deploy(body)).await.map(|()| StatusCode::NO_CONTENT)
}

pub async fn sync(id: Path<String>, Asked { user, tx, body }: Asked<Option<Sync>>) -> Result<Json<Value>, Refusal> {
    let Sync { since: Cursor(since) } = body.unwrap_or_default();
    answer(tx, user, id, since, move |g| Ok(g.answer(Vec::new(), since))).await.map(Json)
}

/// The whole of a request on one match. A refusal keeps what the time has brought.
async fn answer<T: Send + 'static>(
    mut tx: Tx,
    user: User,
    Path(id): Path<String>,
    since: i32,
    act: impl FnOnce(&mut Game) -> Result<T, Refusal> + Send + 'static,
) -> Result<T, Refusal> {
    let id = id.parse().map_err(|_| MATCH_NOT_FOUND)?;
    let answer = advance(&mut tx, user, id, since, act).await?;
    tx.commit().await?;
    answer
}

/// Brings the match up to now and lets `act` change it. The outer error means that nothing may be kept, the inner one is
/// the answer of a request that is saved all the same. The caller commits. Events up to `since` are not read.
async fn advance<T: Send + 'static>(
    tx: &mut Tx,
    user: User,
    id: Uuid,
    since: i32,
    act: impl FnOnce(&mut Game) -> Result<T, Refusal> + Send + 'static,
) -> Result<Result<T, Refusal>, DbError> {
    let Some(mut m) = user.lock_match(tx, id).await? else { return Ok(Err(MATCH_NOT_FOUND)) };
    // In a statement of its own: one that has waited for the lock sees the other tables as they were before the wait.
    let sql = "select (extract(epoch from clock_timestamp()) * 1000)::bigint as now,
        (select coalesce(max(seq), -1) from game.match_inputs where match_id = $1) as inputs,
        (select coalesce(max(seq), 0) from game.match_orders where match_id = $1) as orders,
        (select coalesce(max(seq), 0) from game.match_events where match_id = $1 and side = $2) as events,
        (select coalesce(jsonb_agg(event || jsonb_build_object('seq', seq, 'at', at) order by seq), '[]')
            from game.match_events where match_id = $1 and side = $2 and seq > $3) as told,
        (select jsonb_build_object('verdict', verdict, 'endReason', end_reason, 'voidReason', null, 'score', score,
                'losses', losses, 'standing', jsonb_build_object('board', board, 'pointsGained', points,
                    'rankBefore', rank_before, 'rankAfter', rank_after, 'counted', true))
            from game.results where match_id = $1 and side = $2) as result";
    let side = side_name(m.side);
    let more = m.tx.query(sql, &[(&id, Type::UUID), (&side, Type::TEXT), (&since, Type::INT4)]).await?.remove(0);
    let mut game = read(&m, &more)?;
    let mut record = None;
    if phase_name(game.phase) == "battle" && game.of_this_build() {
        let state: Option<Vec<u8>> = m.row.get("state");
        let state = state.and_then(|z| miniz_oxide::inflate::decompress_to_vec_with_limit(&z, STATE_MOST).ok());
        game.live = state.and_then(|state| Live::resume(&game.map, &state).ok());
        if game.live.is_none() {
            record = Some(m.record().await?);
        }
    }
    let minute = game.minute;
    // Half a second when someone comes back late: not on the thread that serves the others.
    let work = tokio::task::spawn_blocking(move || {
        let start = Instant::now();
        if let Some(record) = record {
            game.rebuild(&record)?;
        }
        game.catch_up();
        let answer = act(&mut game);
        let state = game.live.as_ref().filter(|_| game.changed && game.end.is_none());
        let state = state.map(|live| miniz_oxide::deflate::compress_to_vec(&live.save(), 6));
        Ok::<_, DbError>((game, answer, state, start.elapsed()))
    });
    let (game, answer, state, took) = work.await.map_err(|_| kind("panic"))??;
    log::play(json!({ "match": id.to_string(), "core_ms": took.as_millis() as u64, "minutes": game.minute - minute }));
    if game.changed {
        save(&mut m, &game, state, [more.get("inputs"), more.get("orders")]).await?;
    }
    Ok(answer)
}

fn read(m: &Match, more: &Row) -> Result<Game, DbError> {
    let row = &m.row;
    let bad = |_| kind("record");
    let versions: [Option<String>; 2] = [row.get("rule_version"), row.get("data_version")];
    let versions = if let [Some(rule), Some(data)] = versions { Some([rule, data]) } else { None };
    let turn: Option<&str> = row.get("deploy_turn");
    let turn = turn.map(parse_side).transpose().map_err(bad)?.zip(row.get("deploy_since"));
    let links: Value = row.get("links");
    let links = |side| serde_json::from_value(links.get(side_name(side)).cloned().unwrap_or(json!([]))).map_err(|_| kind("record"));
    let Value::Array(told) = more.get("told") else { return Err(kind("record")) };
    Ok(Game {
        id: m.id.to_string(),
        side: m.side,
        now: more.get("now"),
        map: row.get("map_id"),
        credits: row.get("credits"),
        seed: row.get("seed"),
        versions,
        phase: find(&PHASES, row.get("phase"), "phase").map_err(bad)?,
        setup: row.get("setup"),
        modes: row.get("modes"),
        turn,
        anchor: row.get("anchor_at"),
        milli: row.get("anchor_milli"),
        speed: row.get("speed"),
        paused: row.get("paused"),
        minute: row.get("minute"),
        links: [links(Side::Attacker)?, links(Side::Defender)?],
        rev: row.get("rev"),
        live: None,
        told,
        last_event: more.get("events"),
        result: more.get("result"),
        changed: false,
        new_setup: false,
        orders: Vec::new(),
        events: Vec::new(),
        end: None,
    })
}

/// Writes what the request has changed. `inputs` and `orders` are the numbers of the last ones there.
async fn save(m: &mut Match<'_>, g: &Game, state: Option<Vec<u8>>, [inputs, orders]: [i32; 2]) -> Result<(), DbError> {
    let (id, side) = (m.id, side_name(m.side));
    let given = g.live.as_ref().map_or(Value::Null, |live| serde_json::from_str(&live.inputs()).unwrap_or(Value::Null));
    if given.as_array().is_some_and(|x| !x.is_empty()) {
        let sql = "insert into game.match_inputs (match_id, seq, at, input)
            select $1, $2 + n::int, (x->>'at')::int, x - 'at' - 'order' from jsonb_array_elements($3) with ordinality as t(x, n)";
        m.tx.query(sql, &[(&id, Type::UUID), (&inputs, Type::INT4), (&given, Type::JSONB)]).await?;
    }
    if !g.orders.is_empty() {
        let sql = "insert into game.match_orders (match_id, seq, at, side, unit_id, issuer, command, hex, reason)
            select $1, $2 + n::int, (x->>'at')::int, x->>'side', x->>'unitId', x->>'issuer', x->'command',
                nullif(x->'hex', 'null'), x->>'reason' from jsonb_array_elements($3) with ordinality as t(x, n)";
        m.tx.query(sql, &[(&id, Type::UUID), (&orders, Type::INT4), (&json!(g.orders), Type::JSONB)]).await?;
    }
    if g.end.is_some() {
        m.tx.query("delete from game.match_events where match_id = $1", &[(&id, Type::UUID)]).await?;
    } else if !g.events.is_empty() {
        let sql = "insert into game.match_events (match_id, side, seq, at, event)
            select $1, $2, $3 + n::int, (x->>'at')::int, x - 'at' from jsonb_array_elements($4) with ordinality as t(x, n)";
        let row = [(&id as _, Type::UUID), (&side as _, Type::TEXT), (&g.last_event as _, Type::INT4), (&json!(g.events) as _, Type::JSONB)];
        m.tx.query(sql, &row).await?;
    }

    // One statement: an ended match takes no second one. A setup that is the same is not written again.
    let sql = "update game.matches set phase = $2, rule_version = $3, data_version = $4, setup = coalesce($5, setup), modes = $6,
            deploy_turn = $7, deploy_since = 'epoch'::timestamptz + $8 * interval '1 ms',
            anchor_at = 'epoch'::timestamptz + $9 * interval '1 ms', anchor_milli = $10, speed = $11, paused = $12, minute = $13,
            state = $14, links = $15, rev = rev + 1, end_reason = $16, end_side = $17, end_minute = $18, end_hash = $19,
            ended_at = 'epoch'::timestamptz + $20 * interval '1 ms'
        where id = $1";
    let [rule, data] = g.versions.as_ref().map_or([None, None], |[rule, data]| [Some(rule), Some(data)]);
    let (turn, since) = g.turn.map(|(side, since)| (side_name(side), since)).unzip();
    let end = g.end.as_ref();
    let hash = end.and_then(|e| e.hash.as_ref());
    let links = json!({ "attacker": g.links[0], "defender": g.links[1] });
    m.tx.query(sql, &[
        (&id, Type::UUID),
        (&phase_name(g.phase), Type::TEXT),
        (&rule, Type::TEXT),
        (&data, Type::TEXT),
        (&g.new_setup.then_some(&g.setup), Type::JSONB),
        (&g.modes, Type::JSONB),
        (&turn, Type::TEXT),
        (&since, Type::INT8),
        (&g.anchor, Type::INT8),
        (&g.milli, Type::INT4),
        (&g.speed, Type::INT4),
        (&g.paused, Type::BOOL),
        (&g.minute, Type::INT4),
        (&state, Type::BYTEA),
        (&links, Type::JSONB),
        (&end.map(|e| e.reason), Type::TEXT),
        (&end.and_then(|e| e.by).map(side_name), Type::TEXT),
        (&hash.map(|_| g.minute), Type::INT4),
        (&hash, Type::TEXT),
        (&end.map(|e| e.at), Type::INT8),
    ]).await?;

    // The season is the quarter in Korea at the end. Ranks are for the standings to fill (#107).
    if let (Some(_), Some(r)) = (end, &g.result) {
        let sql = "insert into game.results (match_id, side, user_id, board, board_season, ended_at, verdict, points, end_reason,
                score, losses, faction, opponent_faction)
            select id, $2, coalesce(attacker_user_id, defender_user_id), $3->'standing'->>'board',
                to_char(ended_at at time zone 'Asia/Seoul', 'YYYY-Q'), ended_at, $3->>'verdict',
                ($3->'standing'->>'pointsGained')::int, end_reason, $3->'score', $3->'losses',
                setup->'sides'->$2->>'faction', setup->'sides'->$4->>'faction'
            from game.matches where id = $1";
        let ai = side_name(if m.side == Side::Attacker { Side::Defender } else { Side::Attacker });
        m.tx.query(sql, &[(&id, Type::UUID), (&side, Type::TEXT), (r, Type::JSONB), (&ai, Type::TEXT)]).await?;
    }
    Ok(())
}
