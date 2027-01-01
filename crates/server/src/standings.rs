//! The standings (PRD 11). Nothing of them is stored: they are counted from `game.results` each time (ADR 0002, 4.4).
use crate::{App, INVALID, Refusal};
use axum::Json;
use axum::extract::{RawQuery, State};
use axum::http::header::CACHE_CONTROL;
use axum::response::IntoResponse;
use serde_json::Value;
use std::sync::Arc;
use tokio_postgres::types::Type;

const BOARDS: [&str; 3] = ["pvp", "ai_league", "vs_builtin"];

/// SQL for each user of the results `x` that `which` picks. Without ten matches there is no rank.
// ponytail: counts a whole season each time, 0.1 s at 40,000 results. Then an index on the season, or a table of sums.
fn standings(which: &str) -> String {
    let total = |side: &str| ["objectives", "enemyLosses", "bonus"].map(|part| format!("(score->'{side}'->>'{part}')::int")).join(" + ");
    let (mine, enemy) = (total("mine"), total("enemy"));
    format!("select user_id, points, wins, draws, losses, faction,
            case when games >= 10 then rank() over (partition by games >= 10 order by points desc, wins desc, diff desc) end as rank
        from (select user_id, count(*) as games, sum(points) as points, count(*) filter (where points = 3) as wins,
                count(*) filter (where points = 1) as draws, count(*) filter (where points = 0) as losses,
                sum({mine} - ({enemy})) as diff, mode() within group (order by faction) as faction
            from game.results x where {which} group by user_id) as t")
}

/// `2026-4`.
fn is_season(text: &str) -> bool {
    matches!(text.as_bytes(), [year @ .., b'-', b'1'..=b'4'] if year.len() == 4 && year.iter().all(u8::is_ascii_digit))
}

/// `Leaderboard`, for anyone. The CDN keeps an answer for a minute, so what would only get around it is refused, before the
/// database is asked.
pub async fn leaderboard(State(app): State<Arc<App>>, RawQuery(query): RawQuery) -> Result<impl IntoResponse, Refusal> {
    let (mut board, mut season) = (None, None);
    for part in query.as_deref().unwrap_or("").split('&') {
        match part.split_once('=') {
            Some(("board", b)) if board.is_none() && BOARDS.contains(&b) => board = Some(b),
            Some(("season", s)) if season.is_none() && is_season(s) => season = Some(s),
            _ => return Err(INVALID),
        }
    }
    let board = board.ok_or(INVALID)?;
    let sql = format!("with s as (select coalesce($2, to_char(now() at time zone 'Asia/Seoul', 'YYYY-Q')) as season)
        select jsonb_build_object('board', $1, 'season', season, 'rows', (select coalesce(jsonb_agg(jsonb_build_object(
                'rank', rank, 'displayName', coalesce(display_name, '탈퇴한 사용자'), 'points', points, 'wins', wins, 'draws', draws,
                'losses', losses, 'mainFaction', faction, 'ai', null) order by rank, display_name), '[]')
            from ({}) as t join game.profiles using (user_id) where rank <= 100)) from s",
        standings("board = $1 and board_season = s.season"));
    let mut tx = app.db.begin().await?;
    let all: Value = tx.query(&sql, &[(&board, Type::TEXT), (&season, Type::TEXT)]).await?[0].get(0);
    tx.commit().await?;
    Ok(([(CACHE_CONTROL, "public, s-maxage=60")], Json(all)))
}
