//! A solo match over the API. `advance` is the only way to a match: it locks the row, brings the match up to now, lets the
//! request act and saves (ADR 0002, 4.2).
use crate::ask::{Commands, Control, Cursor, Deploy, Loadout, Resign, Settings, Sync};
use crate::auth::Asked;
use crate::db::{DbError, Tx, kind};
use crate::game::{Game, MATCH_ENDED, PHASES, Phase, phase_name};
use crate::store::{Match, User};
use crate::{FORBIDDEN, INVALID, Refusal, UNAUTHENTICATED, log, standings};
use axum::Json;
use axum::extract::{Path, RawQuery};
use axum::http::StatusCode;
use rules_core::types::Side;
use rules_json::live::Live;
use rules_json::names::{ai_sentence, find, parse_side, side_name};
use serde_json::{Value, json};
use std::time::Instant;
use tokio_postgres::Row;
use tokio_postgres::types::Type;
use uuid::Uuid;

const MATCH_NOT_FOUND: Refusal = Refusal(StatusCode::NOT_FOUND, "match_not_found", None);
const REPLAY_NOT_READY: Refusal = Refusal(StatusCode::CONFLICT, "replay_not_ready", None);
/// A saved state is about 11 KB.
const STATE_MOST: usize = 1 << 20;

/// What a request has to read of a match besides its state: the events after a number, the answers to some commands.
pub(crate) struct Wants {
    since: i32,
    ids: Vec<String>,
}

pub(crate) const NOTHING: Wants = Wants { since: i32::MAX, ids: Vec::new() };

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
        && advance(&mut tx, user, id, NOTHING, |g| Ok(g.end.is_none())).await??
    {
        tx.commit().await?;
        return Ok(Json(json!({ "matchId": id.to_string(), "resumed": true })));
    }
    let id = user.create_solo(&mut tx, [&body.map, &body.season, &body.sides], body.credits, body.speed).await?;
    tx.commit().await?;
    Ok(Json(json!({ "matchId": id.to_string(), "resumed": false })))
}

pub async fn loadout(id: Path<String>, Asked { user, tx, body }: Asked<Loadout>) -> Result<StatusCode, Refusal> {
    answer(tx, user, id, NOTHING, move |g| g.loadout(body)).await.map(|()| StatusCode::NO_CONTENT)
}

pub async fn deploy(id: Path<String>, Asked { user, tx, body }: Asked<Deploy>) -> Result<StatusCode, Refusal> {
    answer(tx, user, id, NOTHING, move |g| g.deploy(body)).await.map(|()| StatusCode::NO_CONTENT)
}

pub async fn sync(Path(id): Path<String>, Asked { user, mut tx, body }: Asked<Option<Sync>>) -> Result<Json<Value>, Refusal> {
    let Sync { commands: Commands(commands), since: Cursor(since), r#as } = body.unwrap_or_default();
    let ids = commands.iter().map(|c| c.id.0.clone()).collect();
    let act = move |g: &mut Game| {
        Game::one_side(&r#as)?;
        let acks = commands.into_iter().map(|c| g.command(c)).collect();
        Ok(g.answer(acks, since))
    };
    let id = id.parse().map_err(|_| MATCH_NOT_FOUND)?;
    let mut answer = advance(&mut tx, user, id, Wants { since, ids }, act).await?;
    // The ranks are counted as the result is saved, which is after `act`.
    if let Some(standing) = answer.as_mut().ok().and_then(|s| s.pointer_mut("/result/standing")).filter(|s| !s.is_null()) {
        [standing["rankBefore"], standing["rankAfter"]] = user.ranks(&mut tx, id).await?;
    }
    tx.commit().await?;
    answer.map(Json)
}

pub async fn control(id: Path<String>, Asked { user, tx, body }: Asked<Control>) -> Result<Json<Value>, Refusal> {
    let wants = Wants { ids: vec![body.id.0.clone()], ..NOTHING };
    answer(tx, user, id, wants, move |g| g.control(body)).await.map(Json)
}

pub async fn resign(id: Path<String>, Asked { user, tx, body }: Asked<Option<Resign>>) -> Result<StatusCode, Refusal> {
    let Resign { during } = body.unwrap_or_default();
    answer(tx, user, id, NOTHING, move |g| g.resign(during)).await.map(|()| StatusCode::NO_CONTENT)
}

/// `AiLog` with the entries after the first `?after=`. It only reads: `sync` is what brings a match up to now.
pub async fn ai_log(
    Path(id): Path<String>,
    RawQuery(query): RawQuery,
    Asked { user, mut tx, .. }: Asked,
) -> Result<Json<Value>, Refusal> {
    let after = query.as_deref().and_then(|q| q.split('&').find_map(|x| x.strip_prefix("after=")));
    let Cursor(after) = after.unwrap_or("0").to_owned().try_into().map_err(|_| INVALID)?;
    let id = id.parse().map_err(|_| MATCH_NOT_FOUND)?;
    let mut entries = user.ai_orders(&mut tx, id, after.into()).await?.ok_or(MATCH_NOT_FOUND)?;
    tx.commit().await?;
    for e in entries.as_array_mut().into_iter().flatten() {
        e["reason"] = ai_sentence(e["reason"].as_str().unwrap_or("")).into();
    }
    Ok(Json(json!({ "entries": entries, "summary": { "calls": 0, "avgResponseMs": null, "fallbacks": 0, "tokens": 0 } })))
}

/// `Replay`, of a battle that is over. Like `sync` it brings the match up to now: the two are asked at the same time.
pub async fn replay(Path(id): Path<String>, Asked { user, mut tx, .. }: Asked) -> Result<Json<Value>, Refusal> {
    let id = id.parse().map_err(|_| MATCH_NOT_FOUND)?;
    let over = |g: &mut Game| if g.phase == Phase::Ended { Ok(()) } else { Err(REPLAY_NOT_READY) };
    let replay = match advance(&mut tx, user, id, NOTHING, over).await? {
        Ok(()) => user.replay(&mut tx, id).await?.ok_or(MATCH_ENDED),
        Err(e) => Err(e),
    };
    tx.commit().await?;
    replay.map(Json)
}

/// The whole of a request on one match. A refusal keeps what the time has brought.
async fn answer<T: Send + 'static>(
    mut tx: Tx,
    user: User,
    Path(id): Path<String>,
    wants: Wants,
    act: impl FnOnce(&mut Game) -> Result<T, Refusal> + Send + 'static,
) -> Result<T, Refusal> {
    let id = id.parse().map_err(|_| MATCH_NOT_FOUND)?;
    let answer = advance(&mut tx, user, id, wants, act).await?;
    tx.commit().await?;
    answer
}

/// Brings the match up to now and lets `act` change it. The outer error means that nothing may be kept, the inner one is
/// the answer of a request that is saved all the same. The caller commits.
pub(crate) async fn advance<T: Send + 'static>(
    tx: &mut Tx,
    user: User,
    id: Uuid,
    wants: Wants,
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
        (select coalesce(jsonb_object_agg(command_id, reason), '{}')
            from game.command_receipts where match_id = $1 and side = $2 and command_id = any($4)) as known,
        (select jsonb_build_object('verdict', verdict, 'endReason', end_reason, 'voidReason', null, 'score', score,
                'losses', losses, 'standing', jsonb_build_object('board', board, 'pointsGained', points, 'counted', true))
            from game.results where match_id = $1 and side = $2) as result";
    let side = side_name(m.side);
    let row = [(&id as _, Type::UUID), (&side as _, Type::TEXT), (&wants.since as _, Type::INT4), (&wants.ids as _, Type::TEXT_ARRAY)];
    let more = m.tx.query(sql, &row).await?.remove(0);
    let mut game = read(&m, &more)?;
    let mut record = None;
    if game.phase == Phase::Battle && game.of_this_build() {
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
    log::play(json!({ "match": id.to_string(), "core_ms": took.as_millis() as u64, "minutes": game.minute - minute,
        "commands": game.asked[0], "rejected": game.asked[1] }));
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
    let (Value::Array(told), Value::Object(known)) = (more.get("told"), more.get("known")) else { return Err(kind("record")) };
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
        count: row.get("command_count"),
        known,
        told,
        last_event: more.get("events"),
        result: more.get("result"),
        changed: false,
        new_setup: false,
        orders: Vec::new(),
        events: Vec::new(),
        receipts: Vec::new(),
        asked: [0, 0],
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
    if !g.receipts.is_empty() {
        let sql = "insert into game.command_receipts (match_id, side, command_id, accepted, reason)
            select $1, $2, x->>'id', x->>'reason' is null, x->>'reason' from jsonb_array_elements($3) as t(x)";
        m.tx.query(sql, &[(&id, Type::UUID), (&side, Type::TEXT), (&json!(g.receipts), Type::JSONB)]).await?;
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
            ended_at = 'epoch'::timestamptz + $20 * interval '1 ms', command_count = $21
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
        (&g.count, Type::INT4),
    ]).await?;

    // The season is the quarter in Korea at the end.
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
        standings::rank(m.tx, id).await?;
    }
    Ok(())
}
