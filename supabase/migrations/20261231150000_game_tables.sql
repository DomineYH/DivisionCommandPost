-- ADR 0002 결정 6의 표. 권한은 앞 파일의 기본 권한에서 오고, 정책이 없으므로 game_server 말고는 아무도 줄을 보지 못한다

-- 이메일은 두지 않는다. auth.users를 따라 지워지지 않게 외래 열쇠도 걸지 않는다
create table game.profiles (
  user_id uuid primary key,
  display_name text,
  name_key text unique,
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  check ((display_name is null) = (name_key is null)),
  check (withdrawn_at is null or display_name is null)
);

-- 이름을 정하기 전에도 저장할 수 있으므로 profiles를 가리키지 않는다
create table game.loadouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null check (char_length(name) between 1 and 30),
  faction text not null,
  units jsonb not null,
  created_at timestamptz not null default now()
);
create index on game.loadouts (user_id, created_at);

create table game.matches (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('ranked', 'friendly', 'practice', 'league', 'solo')),
  map_id text not null,
  season text not null check (season in ('spring', 'summer', 'autumn', 'winter')),
  credits integer not null check (credits in (80, 100, 130)),
  -- 비면 내장 AI
  attacker_user_id uuid references game.profiles,
  defender_user_id uuid references game.profiles,
  seed bigint not null check (seed between 0 and 4294967295),
  -- 부대를 만든 때의 판
  rule_version text,
  data_version text,
  phase text not null default 'loadout' check (phase in ('loadout', 'deploy', 'battle', 'ended')),
  setup jsonb not null default '{}',
  modes jsonb not null default '{}',
  deploy_turn text check (deploy_turn in ('attacker', 'defender')),
  deploy_since timestamptz(3),
  anchor_at timestamptz(3),
  anchor_milli integer not null default 0,
  speed integer not null check (speed in (1, 2, 5, 10)),
  paused boolean not null default false,
  minute integer not null default 0 check (minute >= 0),
  -- 사본이다. 없어도 setup과 match_inputs로 다시 만든다
  state bytea,
  links jsonb not null default '{}',
  rev integer not null default 0,
  command_count integer not null default 0 check (command_count >= 0),
  end_reason text check (end_reason in ('time', 'annihilation', 'resign', 'forfeit', 'void')),
  end_side text check (end_side in ('attacker', 'defender')),
  end_minute integer,
  ended_at timestamptz(3),
  end_hash text,
  check (num_nonnulls(attacker_user_id, defender_user_id) = case kind when 'solo' then 1 else 2 end),
  check (num_nonnulls(rule_version, data_version) in (0, 2)),
  check (phase = 'ended' or (rule_version is null) = (phase = 'loadout')),
  check (phase = 'battle' or state is null),
  check (num_nonnulls(end_reason, ended_at) = case phase when 'ended' then 2 else 0 end),
  check ((end_side is not null) = coalesce(end_reason in ('resign', 'forfeit'), false)),
  -- 무효면 리플레이가 없다
  check (num_nonnulls(end_minute, end_hash) = case when end_reason <> 'void' then 2 else 0 end),
  check (end_hash is null or rule_version is not null)
);
-- 끝나지 않은 1인 대전은 한 사람에 하나
create unique index matches_one_unfinished_solo on game.matches (coalesce(attacker_user_id, defender_user_id)) where kind = 'solo' and phase <> 'ended';

create function game.keep_match() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.phase = 'ended' then
    raise exception 'an ended match does not change' using errcode = 'check_violation';
  end if;
  if new.command_count < old.command_count then
    raise exception 'command_count does not fall' using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function game.keep_match() from public;
create trigger keep_match before update on game.matches for each row execute function game.keep_match();

-- 원본: matches의 seed와 setup, 그리고 이것으로 전투를 다시 만든다
create table game.match_inputs (
  match_id uuid not null references game.matches on delete cascade,
  seq integer not null,
  at integer not null,
  input jsonb not null,
  primary key (match_id, seq)
);

create table game.match_orders (
  match_id uuid not null references game.matches on delete cascade,
  seq integer not null,
  at integer not null,
  side text not null check (side in ('attacker', 'defender')),
  unit_id text not null,
  issuer text not null check (issuer in ('human', 'builtin_ai', 'external_ai')),
  command jsonb not null,
  hex jsonb,
  reason text,
  primary key (match_id, seq)
);

create table game.match_events (
  match_id uuid not null references game.matches on delete cascade,
  side text not null check (side in ('attacker', 'defender')),
  seq integer not null,
  at integer not null,
  event jsonb not null,
  primary key (match_id, side, seq)
);

create table game.command_receipts (
  match_id uuid not null references game.matches on delete cascade,
  side text not null check (side in ('attacker', 'defender')),
  command_id text not null check (char_length(command_id) between 1 and 64),
  accepted boolean not null,
  reason text,
  primary key (match_id, side, command_id),
  check (accepted = (reason is null))
);

create table game.results (
  match_id uuid not null references game.matches on delete cascade,
  side text not null check (side in ('attacker', 'defender')),
  user_id uuid not null references game.profiles,
  board text not null check (board in ('pvp', 'ai_league', 'vs_builtin')),
  board_season text not null check (board_season ~ '^\d{4}-[1-4]$'),
  ended_at timestamptz(3) not null,
  verdict text not null check (verdict in ('decisive_win', 'win', 'draw', 'loss', 'decisive_loss')),
  points integer not null check (points in (0, 1, 3)),
  end_reason text not null check (end_reason in ('time', 'annihilation', 'resign', 'forfeit')),
  score jsonb not null,
  losses jsonb not null,
  faction text not null,
  opponent_faction text not null,
  opponent_user_id uuid references game.profiles,
  rank_before integer,
  rank_after integer,
  primary key (match_id, side)
);
create index on game.results (user_id, ended_at desc);

alter table game.profiles enable row level security;
alter table game.loadouts enable row level security;
alter table game.matches enable row level security;
alter table game.match_inputs enable row level security;
alter table game.match_orders enable row level security;
alter table game.match_events enable row level security;
alter table game.command_receipts enable row level security;
alter table game.results enable row level security;

-- 기록은 더하기만 한다
revoke update, delete on game.match_inputs, game.match_orders, game.command_receipts from game_server;
revoke delete on game.profiles, game.matches, game.results from game_server;
