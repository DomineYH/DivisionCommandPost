// 화면과 게임 API 사이의 계약 (#23). 이 파일은 다른 파일에 의존하지 않는다.
// 모든 요청·응답은 JSON으로 왕복해도 같은 값이다: Date·Map·Set·클래스를 쓰지 않고, undefined에 뜻을 두지 않는다.
// 시각은 둘뿐이다: 게임 시각은 전투가 시작한 뒤 지난 정수 분(시작하는 시는 BattleMap.startHour), 현실 시간은 응답을 만든 순간 기준의 상대 밀리초.

// ── 식별자: 섞어 쓰면 컴파일이 막히도록 상표를 붙인다 ──
type Brand<T, B extends string> = T & { readonly __brand: B };
export type UserId = Brand<string, "UserId">;
export type RoomId = Brand<string, "RoomId">;
export type MatchId = Brand<string, "MatchId">;
export type UnitId = Brand<string, "UnitId">;
// 진영별 일련번호. 한 번의 연속 포착 동안만 유효하고, 끊기면 폐기되며 재포착은 새 번호다 (Q1).
export type ContactId = Brand<string, "ContactId">;
export type CommandId = Brand<string, "CommandId">;
export type UnitTypeId = Brand<string, "UnitTypeId">;
export type MapId = Brand<string, "MapId">;
export type LoadoutId = Brand<string, "LoadoutId">;
export type EventCursor = Brand<string, "EventCursor">;

export type Side = "attacker" | "defender";
export type Hex = { q: number; r: number };
export type GameMinute = number;
export type IsoDateTime = string; // 전투 밖의 날짜 표시용(등록일, 지난 전투)
export type FactionId = "rok" | "kpa" | "pva" | "ija";
export type Branch = "inf" | "art" | "mor" | "arm" | "rec" | "eng" | "at" | "hq";
export type MatchKind = "ranked" | "friendly" | "practice" | "league" | "solo";
export type Board = "pvp" | "ai_league" | "vs_builtin";
export type Season = "spring" | "summer" | "autumn" | "winter";
export type Speed = 1 | 2 | 5 | 10;
export type Provider = "anthropic" | "google";
export type Effort = "low" | "medium" | "high" | "max";

// ── 적: 포착 수준별 판별 유니온 ──
type EnemyDetail =
  | "unitId" | "unitTypeId" | "name" | "branch" | "strength" | "strengthApprox"
  | "morale" | "entrenched" | "moving" | "ammo" | "order" | "faction";
type Without<K extends string> = { readonly [P in K]?: never };

// 정확히 세 키: 위치와 "미식별", 그리고 속성 정보가 없는 접촉 번호 (Q1).
export type UnidentifiedContact = Without<EnemyDetail> & {
  level: "unidentified";
  contactId: ContactId;
  hex: Hex;
};
export type IdentifiedContact = Without<"unitId" | "unitTypeId" | "name" | "morale" | "ammo" | "order" | "faction"> & {
  level: "identified";
  contactId: ContactId;
  hex: Hex;
  branch: Branch;
  strengthApprox: number;
  entrenched: boolean;
  moving: boolean;
};
export type EnemyContact = UnidentifiedContact | IdentifiedContact;

// 마지막으로 본 칸과 게임 시각만. 90분이 지나거나 그 칸이 다시 시야에 들어올 때만 지운다.
// 보지 못한 와해나 재포착으로는 지우지 않는다 (Q2).
export type Ghost = Without<EnemyDetail | "contactId" | "level"> & {
  hex: Hex;
  lastSeenAt: GameMinute;
};

// ── 내 부대 ──
export type UnitOrder =
  | { type: "hold" }
  | { type: "move"; to: Hex }
  | { type: "attack"; target: ContactId }
  | { type: "fire"; at: Hex }
  | { type: "retreat" };

export type OwnUnit = {
  id: UnitId;
  typeId: UnitTypeId;
  name: string;
  branch: Branch;
  group: string;
  hex: Hex;
  strength: number;
  strengthMax: number;
  morale: number;
  ammo: number | null;
  ammoMax: number | null;
  entrench: 0 | 1 | 2 | 3;
  status: "ok" | "retreating" | "destroyed";
  order: UnitOrder;
  path: Hex[];
  nextHexAt: GameMinute | null;
  manual: boolean;
  emplaced: boolean | null;
  patrol: { to: Hex; returnsAt: GameMinute } | null;
};
export type DeployUnit = Omit<OwnUnit, "hex"> & { hex: Hex | null }; // null = 아직 놓지 않음

export type ScoreParts = { objectives: number; enemyLosses: number; bonus: number }; // bonus: 진영 보정(게임 규칙 값, Faction.attackerPoints)
export type ObjectiveState = { id: string; owner: Side };
export type Weather = { kind: "clear" | "cloud" | "rain" | "fog" | "snow" | "storm"; tempC: number };

// seq와 EventCursor는 진영별 공개 사건열의 번호다. 상대에게만 보인 사건은 내 번호열에 끼지 않는다.
// 사건은 그 시점의 내 시야로 고르고, 적 부대 id·접촉 번호·병과를 싣지 않는다.
export type BattleEvent = { seq: number; at: GameMinute } & (
  | { kind: "engagement"; hex: Hex; unitId: UnitId }
  | { kind: "shelling"; hex: Hex; by: "mine" | "enemy" }
  | ({ kind: "retreat"; hex: Hex } & ({ who: "mine"; unitId: UnitId } | { who: "enemy"; unitId?: never }))
  | { kind: "objective"; objectiveId: string; owner: Side }
  | { kind: "command_failed"; commandId: CommandId; reason: CommandRejectReason }
);

// ── 지휘 방식 ──
export type SideCommandSetup =
  | { mode: "manual" }
  | { mode: "builtin" }
  | {
      mode: "external";
      provider: Provider;
      model: string;
      effort: Effort;
      intervalMin: 15 | 30 | 60;
      callCap: number;
      tokenCap: number;
    };
export type AiUsage = { calls: number; tokens: number; fallbacks: number };

// ── 명령 ──
export type Command = { id: CommandId; unitId: UnitId } & (
  | { type: "move"; to: Hex }
  | { type: "attack"; target: ContactId }
  | { type: "stop" }
  | { type: "fire"; at: Hex }
  | { type: "patrol"; to: Hex }
);
export type CommandRejectReason =
  | "not_your_unit" | "unit_gone" | "wrong_branch" | "bad_hex" | "unreachable"
  | "target_not_visible" | "out_of_range" | "no_ammo" | "not_emplaced"
  | "patrol_out" | "match_ended" | "wrong_phase" | "league_ai_only" | "too_many_commands";
// 같은 CommandId를 다시 보내면 처음 접수 결정과 반영 예정 시각을 보존하고 남은 시간만 다시 계산한다.
export type CommandAck =
  | { id: CommandId; accepted: true; appliesInMs: number }
  | { id: CommandId; accepted: false; reason: CommandRejectReason };
export type PendingCommand = { command: Command; appliesInMs: number };

// as: 한 사용자가 양 진영을 가진 연습전에서만 쓴다. 그 밖에는 ApiError("forbidden").
export type SyncRequest = { commands?: Command[]; since?: EventCursor; as?: Side };

// 한 요청에 한 종류의 변경. setup·manual은 L초 뒤, pace는 바로 반영한다.
// pace는 1인 대전 전용이고 대전에서는 ApiError("forbidden") (Q3).
export type ControlRequest = { id: CommandId; as?: Side } & (
  | { kind: "setup"; setup: SideCommandSetup }
  | { kind: "manual"; unitIds: UnitId[]; manual: boolean }
  | { kind: "pace"; speed?: Speed; paused?: boolean }
);

// ── sync 응답 ──
type SyncBase = {
  matchId: MatchId;
  kind: MatchKind;
  mySide: Side;
  mapId: MapId;
  rev: number; // 진영별 단조 증가. 화면은 가진 것보다 작은 rev의 응답을 버린다
  opponent: {
    displayName: string;
    connected: boolean;
    faction: FactionId | null; // 양측 편성 제출 뒤(배치 단계부터) 공개. 편성 단계에서는 null (Q9)
  } | null;
  acks: CommandAck[]; // 이번 요청에 실은 명령마다 하나. 편성·배치 단계면 wrong_phase, 끝났으면 match_ended
};

export type LoadoutSync = SyncBase & {
  phase: "loadout";
  remainingMs: number | null; // 양측에 같이 흐르는 편성 제한 시간. 넘기면 경기가 무효로 끝난다. 혼자 하는 경기(solo, practice)는 제한이 없어 null
  credits: Record<FactionId, number>; // 내 공방에서 진영마다 쓸 수 있는 크레딧. 공격측 1.3배와 진영 보정이 이미 들어 있다
  submitted: boolean;
  opponentSubmitted: boolean;
};
export type DeploySync = SyncBase & {
  phase: "deploy";
  turn: Side;
  remainingMs: number;
  zone: Hex[];
  myUnits: DeployUnit[];
};
export type BattleSync = SyncBase & {
  phase: "battle";
  gameTime: GameMinute;
  remainingMin: number;
  pace: { speed: Speed; paused: boolean; fixed: boolean }; // fixed면 대전이라 바꿀 수 없다
  weather: Weather;
  night: boolean;
  sunsetAt: GameMinute;
  myUnits: OwnUnit[];
  mapWidth: number;
  visibleHexes: number[]; // 칸 번호 r * mapWidth + q. 내 부대와 지형만으로 계산한다
  // 접촉·잔상은 sync 시점이 아니라 고정된 갱신 경계(전투 시작부터 현실 2L초마다, L=0이면 게임 1분마다)에서 바뀐다.
  // 폴링 빈도가 달라도 같은 경과 시간·명령이면 같은 값이다. 배열은 좌표 순.
  contacts: EnemyContact[];
  ghosts: Ghost[];
  enemy: { asOf: GameMinute; ageMs: number; refreshMs: number };
  events: BattleEvent[];
  cursor: EventCursor;
  score: { mine: ScoreParts; enemy: ScoreParts };
  objectives: ObjectiveState[];
  command: { setup: SideCommandSetup; usage: AiUsage | null };
  pending: PendingCommand[];
};
export type EndedSync = SyncBase & { phase: "ended"; result: MatchResult };
export type SyncResponse = LoadoutSync | DeploySync | BattleSync | EndedSync;

// ── 결과와 리플레이 ──
export type Verdict = "decisive_win" | "win" | "draw" | "loss" | "decisive_loss";
export type EndReason = "time" | "annihilation" | "resign" | "forfeit" | "void";
export type VoidReason = "setup" | "version"; // 편성 단계에서 끝남 | 전투를 시작한 규칙이나 자료의 판이 서버와 다름
export type LossSummary = { strengthLost: number; unitsDestroyed: number };
export type MatchResult = {
  verdict: Verdict; // 내 진영 기준
  endReason: EndReason;
  voidReason: VoidReason | null; // 무효(void)일 때만 있다
  score: { mine: ScoreParts; enemy: ScoreParts };
  losses: { mine: LossSummary; enemy: LossSummary };
  // 순위표에 들지 않는 전투면 null. counted가 false면 같은 상대 하루 3판 제한으로 반영되지 않은 판이다.
  standing: {
    board: Board;
    pointsGained: number;
    rankBefore: number | null;
    rankAfter: number | null;
    counted: boolean;
  } | null;
};

export type LoadoutLine = { typeId: UnitTypeId; count: number };
export type Issuer = "human" | "builtin_ai" | "external_ai";
// 끝난 전투는 양측 공개라 내부 부대 id를 쓴다. 공격 대상은 서버가 반영할 때 풀어낸 부대다.
export type ReplayOrder =
  | { type: "move"; to: Hex }
  | { type: "attack"; target: UnitId }
  | { type: "stop" }
  | { type: "fire"; at: Hex }
  | { type: "patrol"; to: Hex };
export type ReplayCommand = {
  at: GameMinute; // 반영된 게임 시각
  order: number; // 같은 게임 분 안의 적용 순서
  side: Side;
  unitId: UnitId;
  issuer: Issuer;
  command: ReplayOrder;
};
export type Replay = {
  matchId: MatchId;
  ruleVersion: string;
  dataVersion: string;
  seed: number;
  mapId: MapId;
  season: Season;
  sides: Record<Side, {
    displayName: string;
    faction: FactionId;
    loadout: LoadoutLine[];
    deployment: { unitId: UnitId; typeId: UnitTypeId; hex: Hex }[];
  }>;
  commands: ReplayCommand[]; // 표시용. 재생은 inputs로 한다
  duration: GameMinute; // 끝난 게임 분
  end: { reason: EndReason; by: Side | null }; // by: 기권·몰수패를 낸 진영. 그 밖에는 null
  commanders: Record<Side, SideCommandSetup["mode"]>; // 전투 시작 때의 지휘 방식
  inputs: ReplayInput[];
  // 실제 전투가 끝 상태에서 낸 해시. CLI 재생기(crates/replay/src/main.rs)와 시험이 이 값과 맞춰 본다(재생 두 번의 자기 일치로 검증하지 않는다).
  // 브라우저 재생기도 끝 프레임을 읽었을 때 맞춰 본다(ReplayPlayer.endCheck). 달라도 재생을 막지 않는다
  endHash: string;
};

// 재생기가 다시 먹이는 엔진 입력: 바깥에서 엔진으로 들어간 것 전부. 화면은 풀어 보지 않고 openReplay에 넘긴다.
// 적용 순서는 (at, order) 오름차순. at분 입력은 at분까지 진행한 상태에 넣고, 그다음에 at+1분으로 진행한다.
// 내장 AI가 낸 명령은 적지 않는다(재생 때 내장 AI가 같은 난수열로 다시 낸다).
export type ReplayInput = { at: GameMinute; order: number } & (
  | { kind: "order"; side: Side; unitId: UnitId; command: ReplayOrder; toward?: Hex } // toward: 공격 때 명령한 진영이 아는 목표 칸
  | { kind: "aim"; unitId: UnitId; toward: Hex | null } // 공격 목표 칸을 장부로 고침. null이면 놓쳐서 마지막 칸까지 이동
  | { kind: "commander"; side: Side; mode: SideCommandSetup["mode"] }
  | { kind: "manual"; unitIds: UnitId[]; manual: boolean }
);

// 재생 화면. 끝난 전투는 양측 공개라 부대는 모두 내부 id와 진영을 싣는다.
// 진영 시야(view: Side)는 지연 0 규칙으로 다시 만든 것이다: 실제 전투 때 화면과 갱신 시점·접촉 번호가 다를 수 있다.
// view가 진영이면 units는 그 진영 부대만, 상대는 contacts·ghosts로만 나온다. view가 "all"이면 units에 양측 전부.
export type ReplayView = Side | "all";
export type ReplayUnit = OwnUnit & { side: Side };
export type ReplayFrame = {
  at: GameMinute;
  ended: EndReason | null;
  weather: Weather;
  night: boolean;
  objectives: ObjectiveState[];
  // 전체 시야는 실제 점수. 진영 시야는 그 진영이 본 점수(전투 중 점수와 같은 규칙, 지연 0으로 다시 만든다):
  // 자기 몫의 적 손실은 그 진영이 관측하던 적의 손실만, 상대 몫과 목표 점수는 실제 값. M2 재생기도 같은 뜻을 구현한다.
  score: Record<Side, ScoreParts>;
} & (
  | { view: "all"; units: ReplayUnit[] }
  | { view: Side; units: ReplayUnit[]; visibleHexes: number[]; contacts: EnemyContact[]; ghosts: Ghost[] }
);
// @/api의 openReplay(replay)가 돌려준다(getGameApi와 같은 예외 접근자: 재생은 서버가 아니라 브라우저의 결정론 코어가 한다).
export interface ReplayPlayer {
  readonly duration: GameMinute;
  frame(at: GameMinute, view: ReplayView): ReplayFrame; // 동기. 뒤로 가면 가까운 저장점에서 다시 돈다
  hash(): string; // 끝 상태 해시. 끝까지 걷는다
  // 끝 상태 해시와 Replay.endHash의 대조. 끝 프레임(at = duration)을 읽기 전에는 unknown이고, 읽은 뒤에는 되감아도 결과가 남는다. 걷지 않는다
  endCheck(): "unknown" | "same" | "different";
}

// ── 외부 AI 기록 (본인 진영) ──
export type AiLog = {
  entries: {
    at: GameMinute;
    commander: "external" | "builtin" | "builtin_fallback";
    unitId: UnitId;
    command: Command["type"];
    hex: Hex | null; // 이동·사격·정찰의 목적 칸, 공격은 명령 당시 대상의 칸
    reason: string;
  }[];
  summary: { calls: number; avgResponseMs: number | null; fallbacks: number; tokens: number };
};
export type AiModelOption = { provider: Provider; model: string; label: string; efforts: Effort[] };

// ── 계정 ──
export type Session = { userId: UserId; displayName: string | null }; // null이면 표시 이름을 아직 정하지 않음
// link: 메일의 링크가 준 값. 쓸 수 없는 링크면 invalid_request
export type SignInRequest = { method: "google" } | { method: "email"; email: string } | { method: "link"; token: string };
// pending: 구글 리디렉션·이메일 확인 대기. 대기 뒤에는 session()으로 확정한다.
export type SignInResult = { status: "signed_in"; session: Session } | { status: "pending" };
export type KeyStatus = { provider: Provider; registered: boolean; registeredAt: IsoDateTime | null };

// ── 방과 대기열 ──
export type RoomSettings = {
  kind: MatchKind;
  mapId: MapId;
  season: Season;
  speed: Speed;
  credits: 80 | 100 | 130;
  sides: "host_attacker" | "host_defender" | "random";
  public: boolean;
};
export type CreateRoomRequest = RoomSettings;
export type CreateSoloRequest = Omit<RoomSettings, "kind" | "public">;
export type Room = {
  id: RoomId;
  code: string;
  hostId: UserId;
  settings: RoomSettings;
  members: { userId: UserId; displayName: string; ready: boolean; connected: boolean; side: Side | null }[];
  status: "waiting" | "started" | "closed";
  matchId: MatchId | null;
};
export type RoomSummary = { id: RoomId; code: string; hostName: string; settings: RoomSettings; memberCount: number };
export type QueueStatus =
  | { state: "idle" }
  | { state: "waiting"; waitedMs: number }
  | { state: "matched"; matchId: MatchId };

// ── 편성·배치 ──
// as: 연습전에서 양 진영을 가진 사용자만 쓴다.
export type LoadoutRequest = { faction: FactionId; units: LoadoutLine[]; command: SideCommandSetup; as?: Side };
// 내 자리를 통째로 바꾼다. 빠진 부대는 서버가 자동 배치. draft면 저장만 하고 차례를 넘기지 않으며, 시간이 다 되면 마지막 초안에서 빈 부대만 자동 배치한다
export type DeployRequest = { placements: { unitId: UnitId; hex: Hex }[]; draft?: boolean; as?: Side };
export type SavedLoadout = { id: LoadoutId; name: string; faction: FactionId; units: LoadoutLine[] };
export type SaveLoadoutRequest = { name: string; faction: FactionId; units: LoadoutLine[] };

// ── 공개 읽기 ──
export type Terrain = "plain" | "hill" | "mountain" | "river" | "sea";
export type MapSummary = { id: MapId; name: string; subtitle: string };
// 칸별 배열의 순서는 칸 번호 r * width + q.
export type BattleMap = MapSummary & {
  width: number;
  height: number;
  terrain: Terrain[];
  elevation: number[];
  roads: number[];
  towns: number[];
  streams: number[];
  objectives: { id: string; name: string; hex: Hex; points: number }[];
  startHour: number; // 전투가 시작하는 시
  history: string;
};

export type Citation = { grade: "A" | "B" | "C"; cite: string; page: string | null };
export type RuleReason = "structure" | "no_formula" | "no_record" | "from_rules";
// 값의 근거. rule이 있으면 조사 기록에서 계산하지 않은 게임 규칙 값이다. rule이 null인데 sources가 비면 "출처 미확인"
export type Basis = { estimated: boolean; sources: Citation[]; rule: RuleReason | null };
export type Stat<T = number> = Basis & { value: T };
// 뒤의 둘은 게임 규칙 값이다(역사 출처 없음, #88): 방어할 때 크레딧(%), 공격할 때 처음부터 갖는 점수. 보정이 없으면 100과 0
export type Faction = { id: FactionId; name: string; era: string; description: string; defenderCreditPct: number; attackerPoints: number };
export type UnitType = {
  id: UnitTypeId;
  faction: FactionId;
  name: string;
  branch: Branch;
  size: string;
  organization: string;
  description: string;
  cost: number;
  costBasis: Basis;
  cap: number;
  capBasis: Basis;
  units: number; // 한 번 사면 생기는 부대 수(데모: 연대 1개 = 대대 3개)
  stats: {
    strength: Stat;
    softAttack: Stat;
    hardAttack: Stat;
    defense: Stat;
    mobility: Stat<string>;
    detection: Stat;
    range: Stat;
    ammo: Stat | null;
  };
};
export type Catalog = {
  factions: Faction[];
  unitTypes: UnitType[];
  standardLoadouts: { faction: FactionId; units: LoadoutLine[] }[]; // 리그전 고정 편성
};

export type Leaderboard = {
  board: Board;
  season: string;
  rows: {
    rank: number;
    displayName: string;
    points: number;
    wins: number;
    draws: number;
    losses: number;
    mainFaction: FactionId;
    ai: { provider: Provider; model: string; effort: Effort; avgCalls: number } | null; // AI 리그만
  }[];
};
export type MyRecord = {
  boards: { board: Board; season: string; points: number; wins: number; draws: number; losses: number; rank: number | null }[];
  matches: {
    matchId: MatchId;
    kind: MatchKind;
    endedAt: IsoDateTime;
    opponentName: string;
    mySide: Side;
    myFaction: FactionId;
    opponentFaction: FactionId;
    verdict: Verdict;
  }[];
};

// ── 알림 ──
export type Channel =
  | { kind: "match"; matchId: MatchId; side?: Side } // side는 양 진영을 가진 연습전에서만
  | { kind: "room"; roomId: RoomId }
  | { kind: "lobby" }
  | { kind: "session" }; // 이 탭이나 다른 탭에서 로그인이 풀렸다
export type Unsubscribe = () => void;

// ── 오류 ──
export type ApiErrorCode =
  | "unauthenticated" | "forbidden" | "invalid_request" | "rate_limited" | "unavailable"
  | "room_not_found" | "room_full" | "room_closed"
  | "match_not_found" | "match_ended" | "wrong_phase" | "not_your_turn"
  | "invalid_loadout" | "invalid_deploy" | "external_ai_not_allowed" | "key_missing"
  | "name_taken" | "name_invalid" | "replay_not_ready";

/**
 * 화면이 부르는 게임 API. 로그인한 사용자 한 명에 묶인 인스턴스이고, 진영은 서버가 사용자로부터 정한다.
 * 호출 실패는 거부된 Promise의 ApiError(src/api/errors.ts)다. 명령 하나하나의 거부는 오류가 아니라 응답 자료다.
 * HTTP·Supabase 직접 읽기의 실패를 ApiError로 바꾸는 것은 실제 어댑터(M3·M4)의 책임이다.
 */
export interface GameApi {
  // 계정 (실제: Supabase Auth, profiles, api_keys)
  session(): Promise<Session | null>;
  signIn(req: SignInRequest): Promise<SignInResult>;
  signOut(): Promise<void>;
  setDisplayName(name: string): Promise<Session>;
  withdraw(): Promise<void>; // 되돌릴 수 없다. 끝나면 로그아웃이다
  keyStatus(): Promise<KeyStatus[]>;
  putKey(provider: Provider, key: string): Promise<void>;
  deleteKey(provider: Provider): Promise<void>;

  // 방과 대기열. 자동 매칭 성사는 lobby 알림 뒤 queueStatus()로 읽는다
  createRoom(req: CreateRoomRequest): Promise<Room>;
  joinRoom(req: { code: string }): Promise<Room>;
  room(roomId: RoomId): Promise<Room>;
  openRooms(): Promise<RoomSummary[]>;
  setReady(roomId: RoomId, ready: boolean): Promise<Room>;
  leaveRoom(roomId: RoomId): Promise<void>;
  enterQueue(): Promise<QueueStatus>;
  leaveQueue(): Promise<void>;
  queueStatus(): Promise<QueueStatus>;

  // 전투
  // 방 없이 1인 대전을 만든다. 끝나지 않은 것이 있으면 새로 만들지 않고 그것을 준다(resumed)
  createSolo(req: CreateSoloRequest): Promise<{ matchId: MatchId; resumed: boolean }>;
  submitLoadout(matchId: MatchId, req: LoadoutRequest): Promise<void>;
  submitDeploy(matchId: MatchId, req: DeployRequest): Promise<void>;
  sync(matchId: MatchId, req?: SyncRequest): Promise<SyncResponse>;
  control(matchId: MatchId, req: ControlRequest): Promise<CommandAck>;
  // 편성 단계: 누구의 패배도 아닌 무효. 배치 단계: wrong_phase. 전투 단계: 부른 쪽 패배.
  // during을 주면 서버의 지금 단계가 그것일 때만 끝낸다. 아니면 아무것도 바꾸지 않고 wrong_phase(끝난 경기는 match_ended)
  resign(matchId: MatchId, req?: { during: "loadout" }): Promise<void>;
  replay(matchId: MatchId): Promise<Replay>; // 자료만. 재생기는 #24에서 정한다. 전투 없이 무효로 끝난 경기는 match_ended
  aiLog(matchId: MatchId): Promise<AiLog>;

  // 공개 읽기 (실제: Supabase 직접 읽기)
  maps(): Promise<MapSummary[]>;
  map(mapId: MapId): Promise<BattleMap>;
  catalog(): Promise<Catalog>;
  aiModels(): Promise<AiModelOption[]>;
  leaderboard(board: Board, season?: string): Promise<Leaderboard>;
  myRecord(): Promise<MyRecord>;
  savedLoadouts(): Promise<SavedLoadout[]>;
  saveLoadout(req: SaveLoadoutRequest): Promise<SavedLoadout>;
  deleteLoadout(id: LoadoutId): Promise<void>;

  // 알림: 내용 없는 힌트. 받은 쪽이 sync 등을 다시 부른다
  onNotify(channel: Channel, cb: () => void): Unsubscribe;
}
