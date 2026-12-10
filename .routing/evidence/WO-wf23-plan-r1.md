# 계획 WO-wf23-plan-r1 — 「M1: 게임 API 인터페이스와 가짜 서버」(#23)

- task_id: wf-23 · role: planner · input_version: m1/integration@a2c7ec6 · 작성 2026-12-10
- 웹 브라우저 역사·군사 교육 게임 「사단 지휘소」의 클라이언트 API 계층 설계 계획이다. 군사 용어는 게임 규칙과 역사 고증 자료다.
- 근거 표시: `[#N]` 이슈, `[PRD n장]`, `[파일:줄]`, 그 밖은 **measured**(직접 확인) / **inferred**(자료에서 추론) / **guess**(근거 약함).
- 이 계획은 코드를 실행해 보지 않았다. 작업 디렉터리에 `node_modules`가 없어 lint·test를 돌려 볼 수 없었다(measured). lint 규칙 문법과 `@ts-expect-error` 허용 여부는 구현자가 첫 단계에서 확인한다.

## 0. 요약

1. `GameApi`는 끝점마다 메서드 하나인 평평한 인터페이스 하나로 하고, **사용자 한 명에 묶인 인스턴스**로 만든다(진영은 서버가 사용자로부터 정한다). host 결정 1~4를 모두 따른다. 이의 없음.
2. 적 표현은 `level` 판별 유니온이다. 내부 부대 id는 **식별·미식별 어느 쪽에도 넣지 않는다**. 대신 "한 번의 포착 동안만 유효한 접촉 번호(`ContactId`)"를 권장한다. 이슈 문장("위치와 미식별 말고 다른 필드가 없어야")을 글자 그대로 읽으면 어긋나므로 **열린 질문 Q1**로 올렸다.
3. 진영별 걸러내기는 가짜 서버 안의 **순수 함수 하나(`fog.ts`)가 허용 목록 방식으로 새 객체를 조립**한다. 응답은 클라이언트 경계에서 JSON으로 한 번 복제한다.
4. 가짜 서버는 실제 서버처럼 **요청이 올 때 따라잡는다**. 타이머는 알림을 보내는 데만 쓴다.
5. 데모의 잔상 규칙 두 가지(적이 와해되면 잔상 삭제, 재포착하면 옛 잔상 소멸)는 시야 밖 정보를 흘린다. 고쳐서 옮길 것을 권장한다(**Q2**).
6. PRD 10장 표에 없는데 화면 이슈가 요구하는 것이 있다: 1인 대전 배속·일시정지, 준비 상태, 방 읽기, 가짜 로그인, 관측 칸. 계약에 넣는 안을 적고 **Q3~Q6**으로 올렸다.
7. 구현은 두 지시서로 나누기를 권장한다. ① 계약 타입과 lint 경계 → host 검토 → ② 가짜 서버. 계약이 비싼 부분이고 가짜 서버는 다시 짜기 싸다.

---

## 1. design_note

### 1.1 data_shape

아래는 `src/api/types.ts`의 초안이다. 이름을 바꾸는 것은 비싸고, 필드를 더하는 것은 싸다. `OwnUnit`의 세부 필드는 #24에서 데모 엔진 상태에 맞춰 더할 수 있다.

**공통 규칙**
- 모든 요청·응답 타입은 JSON으로 왕복해도 같은 값이어야 한다. `Date`, `Map`, `Set`, 클래스 인스턴스, `undefined`에 뜻을 둔 필드를 쓰지 않는다. M3·M4에서 HTTP로 바꿀 때 그대로 쓰기 위해서다 [PRD 10장].
- 시각은 두 가지뿐이다. 게임 시각은 전투 시작(06:00)부터 지난 **정수 분** [EO-wf2-R1-r2 "전투_시간"]. 현실 시간은 절대 시각이 아니라 **남은/지난 밀리초**로 준다. 서버와 브라우저의 시계를 맞출 필요가 없어진다(inferred).
- 좌표는 데모와 같은 `{q, r}`(q 0..43, r 0..29)이다 [#25 "좌표계는 엔진(데모)과 같게", EO-wf2-R1-r2 "system_프롬프트"].

```ts
// ── 식별자: 섞어 쓰면 컴파일이 막히도록 상표를 붙인다 ──
type Brand<T, B extends string> = T & { readonly __brand: B };
export type UserId = Brand<string, "UserId">;
export type RoomId = Brand<string, "RoomId">;
export type MatchId = Brand<string, "MatchId">;
export type UnitId = Brand<string, "UnitId">;         // 내 부대에만 쓴다
export type ContactId = Brand<string, "ContactId">;   // 적 접촉 번호. UnitId와 호환되지 않는다
export type CommandId = Brand<string, "CommandId">;   // 화면이 만든다(crypto.randomUUID)
export type UnitTypeId = Brand<string, "UnitTypeId">;
export type MapId = Brand<string, "MapId">;
export type EventCursor = Brand<string, "EventCursor">;

export type Side = "attacker" | "defender";
export type Hex = { q: number; r: number };
export type GameMinute = number;                       // 정수, 0..2160
export type FactionId = "rok" | "kpa" | "pva" | "ija"; // 데모 코드 그대로 [EO-wf2-R1-r2 "탄약_보충"]
export type Branch = "inf" | "art" | "mor" | "arm" | "rec" | "eng" | "at" | "hq"; // [EO-wf2-R1-r2 "병과_TYPE_NAME"]
export type MatchKind = "ranked" | "friendly" | "practice" | "league" | "solo";   // [GLOSSARY, PRD 9장 matches]
export type Speed = 1 | 2 | 5 | 10;
export type Provider = "anthropic" | "google";         // [#16]
export type Effort = "low" | "medium" | "high" | "max"; // 낮음·보통·높음·최고 [#16]
```

**적: 포착 수준별 판별 유니온** [#23, PRD 10장 "sync 응답에 담기는 것"]

```ts
// 미식별·잔상에 들어가면 안 되는 이름들. 선택 속성 never로 막아, 변수에 담아 넘겨도 컴파일이 실패한다.
type EnemyDetail =
  | "unitId" | "unitTypeId" | "name" | "branch" | "strength" | "strengthApprox"
  | "morale" | "entrenched" | "moving" | "ammo" | "order" | "faction";
type Without<K extends string> = { readonly [P in K]?: never };

export type UnidentifiedContact = Without<EnemyDetail> & {
  level: "unidentified";
  contactId: ContactId;          // Q1: 빼는 안(A)도 있다
  hex: Hex;
};
export type IdentifiedContact = Without<"unitId" | "unitTypeId" | "name" | "morale" | "ammo" | "order"> & {
  level: "identified";
  contactId: ContactId;
  hex: Hex;
  branch: Branch;
  strengthApprox: number;        // 100명 단위 반올림, 최소 50 [EO-wf2-R1-r2 "포착_단계"]
  entrenched: boolean;           // 진지 2단계 이상인지만
  moving: boolean;
};
export type EnemyContact = UnidentifiedContact | IdentifiedContact;

// 잔상: 마지막으로 본 위치와 게임 시각만 [#23]. 접촉 번호도, 당시 포착 수준도 없다.
export type Ghost = Without<EnemyDetail | "contactId" | "level"> & {
  hex: Hex;
  lastSeenAt: GameMinute;
};
```

- 식별한 적에 담는 정보(병과, 대략 병력, 진지 여부, 이동 여부)는 데모와 같다. 사기와 부대 이름은 식별해도 주지 않는다 [EO-wf2-R1-r2 "포착_단계_미식별_식별": "사기는 불명"].
- TypeScript는 구조적 타입이라 `Without`이 없으면 여분 필드를 가진 객체가 변수 경유로 통과한다. 그래도 **실행 중 여분 필드까지 막지는 못한다**(`as` 단언, `any`). 그래서 안개 테스트가 실행 시점의 키 집합을 따로 검사한다(5장).

**내부 식별자를 미식별 적에 넣으면 추적이 가능해지는가 — 판단: 가능해진다. 넣지 않는다.**

| 무엇이 새는가 | 설명 |
| --- | --- |
| 재포착 연결 | 시야에서 사라졌다 다른 곳에 나타난 "?"가 같은 부대임을 안다. 보지 못한 이동 경로를 알게 된다 |
| 병과 누설 | 식별했던 부대가 사라졌다가 미식별로 다시 잡히면, id가 같으므로 병과와 병력을 그대로 안다 |
| 전투 서열 집계 | 지금까지 본 서로 다른 id를 세면 적 부대 수의 하한을 정확히 안다 |
| id 값 자체 | id가 편성 순서나 부대 종류에서 만들어지면(`r-art-2` 같은) 값만으로 병과가 샌다 |

데모의 외부 AI 상황 보고는 미식별 적과 잔상에도 부대 id를 싣는다 [EO-wf2-R1-r2 "aiState_필드": enemies와 last_seen의 `id`]. #24에서 옮길 때 그대로 두면 AI-6("그 진영이 볼 수 있는 정보만")과 어긋난다. #24 지시서에 넣을 것.

**권장: 접촉 번호(`ContactId`)** — 진영마다 따로 매기고, 한 번의 연속 포착 동안만 유효하다.

- 발급: 지난 갱신에 없던 부대가 이번 갱신에서 포착되면 새 번호를 준다. 진영별 일련번호(`c1`, `c2`, …)이고 부대 id에서 만들지 않는다. 두 진영이 계수기를 같이 쓰지 않는다(같이 쓰면 상대의 포착 횟수가 샌다).
- 유지: 계속 보이는 동안에는 미식별↔식별이 바뀌어도 같은 번호다. 계속 지켜본 쪽이 정당하게 아는 것이다.
- 폐기: 포착이 끊기면 그 번호는 끝난다. 다시 잡히면 **새 번호**다. 잔상에는 번호를 싣지 않는다.
- 응답의 `contacts`와 `ghosts` 배열은 부대 순서가 아니라 좌표 순으로 정렬한다(배열 순서로 추적하는 것을 막는다).

번호가 필요한 이유 세 가지다.
1. 공격 명령의 대상을 가리켜야 한다. 데모는 전투 중 한 칸에 여러 부대가 설 수 있어 칸만으로는 대상이 하나로 정해지지 않는다 [Demo/사단지휘소.html:351 "배치 단계에서만 쓰는 점유표", measured].
2. 적 정보는 2L초 늦다. 번호로 가리키면 서버가 그 부대의 지금 위치로 풀어 준다. 칸으로 가리키면 그사이 비켜난 적을 놓친다.
3. 렌더러가 앞뒤 두 위치를 0.3초 동안 이어 그리려면 짝을 알아야 한다 [#8 열린 질문 4, #25].

**내 부대와 `sync` 응답**

```ts
export type UnitOrder =
  | { type: "hold" }
  | { type: "move"; to: Hex }
  | { type: "attack"; target: ContactId }
  | { type: "fire"; at: Hex }
  | { type: "retreat" };

export type OwnUnit = {                 // 기준: 데모 aiState의 units 필드 [EO-wf2-R1-r2 "aiState_필드"]
  id: UnitId; typeId: UnitTypeId; name: string; branch: Branch;
  group: string;                        // 편제 묶음(부대 현황 창의 편제 순 정렬) [#27]
  hex: Hex;
  strength: number; strengthMax: number;
  morale: number;                       // 0..100
  ammo: number | null; ammoMax: number | null;   // 포병·박격포만
  entrench: 0 | 1 | 2 | 3;
  status: "ok" | "retreating" | "destroyed";
  order: UnitOrder;
  path: Hex[];                          // 다음 칸부터 목적지까지
  nextHexAt: GameMinute | null;         // path[0]에 들어서는 게임 시각. 화면이 보간에 쓴다
  manual: boolean;                      // 수동 지정 [GLOSSARY]
  emplaced: boolean | null;             // 방열(포병)
  patrol: { to: Hex; returnsAt: GameMinute } | null;
};

export type ScoreParts = { objectives: number; enemyLosses: number }; // 합계는 화면이 더한다 [#8 열린 질문 6]
export type ObjectiveState = { id: string; owner: Side };
export type Weather = { kind: "clear" | "cloud" | "rain" | "fog" | "snow" | "storm"; tempC: number }; // 데모 6종, 이름은 #24에서 확정(guess)

export type BattleEvent = { seq: number; at: GameMinute } & (
  | { kind: "engagement"; hex: Hex; unitId: UnitId }
  | { kind: "shelling"; hex: Hex; by: "mine" | "enemy" }
  | { kind: "retreat"; hex: Hex; who: "mine" | "enemy"; unitId?: UnitId }
  | { kind: "objective"; objectiveId: string; owner: Side }
  | { kind: "command_failed"; commandId: CommandId; reason: CommandRejectReason }
);  // 적 부대 id·접촉 번호·병과는 싣지 않는다. 내 부대가 겪었거나 그때 내 시야 안의 칸에서 일어난 것만.

export type SideCommandSetup =
  | { mode: "manual" }
  | { mode: "builtin" }
  | { mode: "external"; provider: Provider; model: string; effort: Effort;
      intervalMin: 15 | 30 | 60; callCap: number; tokenCap: number };
export type AiUsage = { calls: number; tokens: number; fallbacks: number };

type SyncBase = {
  matchId: MatchId; kind: MatchKind; mySide: Side; mapId: MapId;
  opponent: { displayName: string; connected: boolean } | null;  // 상대의 지휘 방식은 없다 [#28]
};

export type LoadoutSync = SyncBase & {
  phase: "loadout"; credits: number;            // 공격측은 1.3배가 이미 곱해진 값 [#10]
  submitted: boolean; opponentSubmitted: boolean;
};
export type DeploySync = SyncBase & {
  phase: "deploy"; turn: Side;                  // 방어측 먼저 [#10]
  remainingMs: number;                          // 진영당 현실 5분
  zone: Hex[]; myUnits: OwnUnit[];              // 놓지 않은 부대는 hex가 {q:-1,r:-1}
  // 상대 부대에 대한 필드는 타입에 없다 [#32]
};
export type BattleSync = SyncBase & {
  phase: "battle";
  gameTime: GameMinute; remainingMin: number;
  pace: { speed: Speed; paused: boolean; fixed: boolean };     // fixed면 대전(바꿀 수 없음)
  weather: Weather; night: boolean; sunsetAt: GameMinute;
  myUnits: OwnUnit[];
  visibleHexes: number[];                       // r*44+q. 내 부대만으로 계산한 관측 칸 (Q6)
  contacts: EnemyContact[]; ghosts: Ghost[];
  enemy: { asOf: GameMinute; ageMs: number; refreshMs: number };  // "적 위치 갱신 2초마다 · 마지막 N초 전" [#26]
  events: BattleEvent[]; cursor: EventCursor;
  score: { mine: ScoreParts; enemy: ScoreParts };
  objectives: ObjectiveState[];
  command: { setup: SideCommandSetup; usage: AiUsage | null };    // 내 진영 것만
  acks: CommandAck[];                           // 이번 요청에 실은 명령마다 하나
  pending: PendingCommand[];                    // 아직 반영되지 않은 내 명령 전부
};
export type EndedSync = SyncBase & { phase: "ended"; result: MatchResult };
export type SyncResponse = LoadoutSync | DeploySync | BattleSync | EndedSync;
```

**명령** [#26 BT-1, EO-wf2-R1-r2 "지원_액션_6종"]

```ts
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
  | "patrol_out" | "match_ended";
export type CommandAck =
  | { id: CommandId; accepted: true; appliesInMs: number }
  | { id: CommandId; accepted: false; reason: CommandRejectReason };
export type PendingCommand = { command: Command; appliesInMs: number };

export type SyncRequest = { commands?: Command[]; since?: EventCursor; as?: Side };
// as: 한 사용자가 양 진영을 가진 연습전에서만 쓴다 [PRD 2장 시나리오 4]. 그 밖에는 forbidden.

export type ControlRequest = {
  id: CommandId;
  setup?: SideCommandSetup;                               // L초 뒤 반영 [#28]
  manual?: { unitIds: UnitId[]; manual: boolean };        // L초 뒤 반영
  pace?: { speed?: Speed; paused?: boolean };             // 바로 반영. 1인 대전 전용 (Q3)
  as?: Side;
};
```

- 명령은 **부대 하나에 하나**다. 여러 부대에 내리면 화면이 부대 수만큼 만든다. 명령마다 번호가 있어 거부를 부대별로 알릴 수 있고("N개 중 M개만" [#26]), PRD의 `commands` 테이블도 부대 단위다 [PRD 9장].
- 같은 `CommandId`를 다시 보내면 처음과 같은 `ack`를 돌려주고 한 번만 반영한다. #26의 "명령이 사라지거나 두 번 반영되지 않는다"의 근거가 된다.
- 여러 부대를 같은 칸으로 보내면 서버가 주변 칸으로 나눈다(데모의 `freeNear`) [Demo/사단지휘소.html:731]. 화면은 나눌 칸을 계산하지 않는다.
- AI가 지휘 중인 부대에 명령하면 서버가 반영 시점에 그 부대를 수동 지정으로 바꾼다 [#8 열린 질문 1]. 화면은 `command.setup.mode`와 `unit.manual`을 보고 토스트를 띄운다.

**알림 채널** [PRD 10장 실시간 채널]

```ts
export type Channel =
  | { kind: "match"; matchId: MatchId; side?: Side }   // side는 양 진영을 가진 연습전에서만
  | { kind: "room"; roomId: RoomId }
  | { kind: "lobby" };
export type Unsubscribe = () => void;
// 콜백에 인자가 없다. "내용 없는 알림"을 타입으로 못박는다 [#13, #23].
```

**오류** (4장 참고)

```ts
export type ApiErrorCode =
  | "unauthenticated" | "forbidden" | "invalid_request" | "rate_limited" | "unavailable"
  | "room_not_found" | "room_full" | "room_closed"
  | "match_not_found" | "match_ended" | "wrong_phase" | "not_your_turn"
  | "invalid_loadout" | "invalid_deploy" | "external_ai_not_allowed" | "key_missing"
  | "name_taken" | "name_invalid" | "replay_not_ready";
export class ApiError extends Error {            // src/api/errors.ts (실행 값이라 types.ts와 나눈다)
  constructor(readonly code: ApiErrorCode, readonly detail?: string) { super(code); }
}
```

**`GameApi`** — 메서드마다 대응하는 실제 서비스의 길을 적었다.

```ts
export interface GameApi {
  // ── 계정 (실제: Supabase Auth, profiles, api_keys) ── Q5
  session(): Promise<Session | null>;
  signIn(req: { method: "google" } | { method: "email"; email: string }): Promise<Session>;
  signOut(): Promise<void>;
  setDisplayName(name: string): Promise<Session>;                // name_taken, name_invalid
  keyStatus(): Promise<KeyStatus[]>;                             // 등록 여부만 [PRD 9장 api_keys]
  putKey(provider: Provider, key: string): Promise<void>;        // PUT /api/keys/{provider}
  deleteKey(provider: Provider): Promise<void>;                  // DELETE /api/keys/{provider}

  // ── 방과 대기열 ──
  createRoom(req: CreateRoomRequest): Promise<Room>;             // POST /api/rooms
  joinRoom(req: { code: string }): Promise<Room>;                // POST /api/rooms/join
  room(roomId: RoomId): Promise<Room>;                           // rooms 읽기 (Q4)
  openRooms(): Promise<RoomSummary[]>;                           // 공개 방 읽기
  setReady(roomId: RoomId, ready: boolean): Promise<Room>;       // 표에 없음 (Q4)
  leaveRoom(roomId: RoomId): Promise<void>;                      // 표에 없음 (Q4)
  enterQueue(): Promise<QueueStatus>;                            // POST /api/queue
  leaveQueue(): Promise<void>;                                   // DELETE /api/queue
  queueStatus(): Promise<QueueStatus>;                           // queue 읽기(본인)

  // ── 전투 ──
  submitLoadout(matchId: MatchId, req: LoadoutRequest): Promise<void>;   // POST …/loadout
  submitDeploy(matchId: MatchId, req: DeployRequest): Promise<void>;     // POST …/deploy
  sync(matchId: MatchId, req?: SyncRequest): Promise<SyncResponse>;      // POST …/sync
  control(matchId: MatchId, req: ControlRequest): Promise<CommandAck>;   // POST …/control
  resign(matchId: MatchId): Promise<void>;                               // POST …/resign
  replay(matchId: MatchId): Promise<Replay>;                             // GET …/replay
  aiLog(matchId: MatchId): Promise<AiLog>;                               // ai_calls 읽기(본인) [#28]

  // ── 공개 읽기 (실제: Supabase 직접 읽기) ──
  maps(): Promise<MapSummary[]>;
  map(mapId: MapId): Promise<BattleMap>;                         // 지형 격자, 목표 지점, 배치 구역 [#25]
  catalog(): Promise<Catalog>;                                   // 진영, 부대 종류, 표준 편성, 출처 [#31, #35]
  aiModels(): Promise<AiModelOption[]>;                          // 가짜 목록 [#28]
  leaderboard(board: "pvp" | "ai_league" | "vs_builtin", season?: string): Promise<Leaderboard>;
  myRecord(): Promise<MyRecord>;                                 // 전적과 지난 전투 [#33 AC-4]
  savedLoadouts(): Promise<SavedLoadout[]>;                      // loadouts(본인) [#31 OR-2]
  saveLoadout(req: SaveLoadoutRequest): Promise<SavedLoadout>;
  deleteLoadout(id: string): Promise<void>;

  // ── 알림 ──
  onNotify(channel: Channel, cb: () => void): Unsubscribe;       // 동기 반환. Supabase Realtime 구독
}
```

- `POST /api/internal/ai-step`은 DB 예약 작업만 부르므로 인터페이스에 없다 [PRD 10장].
- 나머지 요청·응답 타입(`Room`, `CreateRoomRequest`, `LoadoutRequest`, `DeployRequest`, `MatchResult`, `Replay`, `Catalog`, `Leaderboard` 등)의 필드는 구현 지시서 ①에서 쓰고 host가 검토한다. 필드의 출처는 다음과 같다.

| 타입 | 담는 것 | 근거 |
| --- | --- | --- |
| `CreateRoomRequest` | 방 유형, 전장, 계절, 배속, 크레딧(80·100·130), 공방 배정(방장이 고름·무작위), 공개 여부 | #30, EO-wf2-R1-r2(크레딧) |
| `Room` | 방 코드, 방장, 참가자(표시 이름, 준비, 연결), 설정, 상태, 시작되면 `matchId` | #30 |
| `LoadoutRequest` | 진영, 구매 목록(`unitTypeId`, 수량), `SideCommandSetup` | #31, #9 |
| `DeployRequest` | 배치 목록(`unitId`, `hex`). 빠진 부대는 서버가 자동 배치 | #32, #10 |
| `MatchResult` | 5단계 판정, 양측 `ScoreParts`, 손실 요약, 종료 사유(`time`·`annihilation`·`resign`·`forfeit`·`void`), 포인트와 순위 변동, 반영 여부 | #33, #10, EO-wf2-R1-r2(판정) |
| `Replay` | 규칙 판, 데이터 판, 시드, 전장, 양측 편성과 배치, 명령 기록(반영된 게임 시각, 진영, 부대, 명령, 낸 주체) | #34, PRD 9장 |
| `Catalog` | 진영, 부대 종류. 능력치 값마다 `{ value, estimated, sources: [{ grade: "A"|"B"|"C", cite, page? }] }` | #35, PRD 5.5 |
| `Leaderboard` | 순위, 표시 이름, 포인트, 승·무·패, 주 진영. AI 리그는 제공사·모델·effort·평균 호출 수 | #33, PRD 11장 |
| `AiLog` | 항목(게임 시각, 지휘자, 부대, 명령, 이유)과 요약(호출 수, 평균 응답, 대체 횟수, 토큰) | #28 |
| `KeyStatus` | `{ provider, registered, registeredAt }`. 키 값은 어떤 응답 타입에도 없다 | #29, PRD 12장 |

- 리플레이 명령 기록의 게임 시각은 낸 시각이 아니라 **반영된 시각**으로 적는다. 지연 설정이 달라도 같은 기록이면 같은 결과가 나온다(inferred, #24·#34의 해시 일치 조건).

### 1.2 state_owners

| 상태 | 단 하나의 소유자 | 다른 곳이 하는 일 |
| --- | --- | --- |
| 방(참가자, 준비, 코드) | `FakeServer.rooms` | 화면은 마지막 응답만 들고 있고 고치지 않는다 |
| 사용자, 표시 이름, 키 등록 여부, 저장한 편성 | `FakeServer.users` | 키 원문은 어디에도 두지 않는다. `putKey`는 형식만 보고 버린다 |
| 편성(제출본) | 전투 기록 `Match.sides[side].loadout` | — |
| 전투 상태(양측 전체) | 전투마다 하나인 `BattleSim` 인스턴스 | `FakeServer`는 `sim.truth()`를 읽기만 한다. 고치는 길은 `step()`과 `apply()`뿐 |
| 게임 시각의 기준점(현실 시각, 게임 분, 배속, 일시정지) | `Match.pace` | 지금 게임 시각은 여기서 계산한다. 따로 저장하지 않는다 |
| 진영별 마지막 적 갱신 시각, 그때의 적 응답, 접촉 장부, 잔상 | `Match.fog[side]` (`fog.ts`의 타입) | `sync`만 갱신한다 |
| 대기 중인 명령과 처리한 `CommandId` | `Match.queue` | — |
| 사건 기록과 번호 | `Match.events` | 진영별 걸러내기는 응답을 만들 때 |
| 지연 설정 L | `FakeServer`의 `delay` 값 하나 | `src/api/dev.ts`만 바꾼다. 브라우저 저장은 `dev.ts`가 맡는다 |
| 구독자 목록 | `FakeServer` 안의 `Notifier` | — |
| 지금 시각, 타이머 | 주입한 `Clock` | 가짜 서버 코드는 `Date.now`, `setTimeout`, `Math.random`을 직접 부르지 않는다 |
| 지금 로그인한 사용자와 그 `GameApi` | `src/api/index.ts` | 화면은 `getGameApi()`로만 얻는다 |
| 계약 타입 | `src/api/types.ts` | 가짜 서버 안쪽 타입(`fake/model.ts`)은 `index.ts`에서 내보내지 않는다 |

**시간의 모델** (host 결정 2, 3)

- `Clock = { now(): number; setTimeout(fn: () => void, ms: number): () => void }`. 기본은 시스템 시계, 테스트는 `ManualClock.advance(ms)`. 기본 시계가 전역 `Date`와 `setTimeout`을 쓰므로 Playwright의 `page.clock`으로도 e2e에서 시간을 돌릴 수 있다(inferred).
- **따라잡기**: 가짜 서버는 스스로 전투를 돌리지 않는다. 요청이 오면 `catchUp(now)`가 지금 게임 시각까지 `sim.step()`을 돌린다. 그 사이에 반영 시각이 된 명령은 반영 시각 순서(같으면 접수 순서)로 끼워 넣는다 [PRD 7장 1~4번].
- **명령 지연**: 접수한 현실 시각 + L초에 반영한다. 게임 시간이 아니라 현실 시간이다. 일시정지 중에도 L초 뒤에 반영된다(데모도 일시정지 중 명령을 받는다) [EO-wf2-R1-r2 "일시정지_동작"].
- **적 갱신**: `sync`가 왔을 때 `now − Match.fog[side].lastRefreshAt ≥ 2L초`면 적 응답을 새로 만들고, 아니면 지난 것을 그대로 준다. 내 부대는 늘 지금 상태다. L=0이면 매번 새로 만든다.
- **알림**: 타이머는 알림에만 쓴다. ① 명령·`control`이 반영되는 시각에 양 진영 채널로, ② 전투가 도는 동안 1초마다 양 진영 채널로(실제 서비스에서 상대의 `sync`가 1~2초마다 상태를 진행시키는 것을 흉내 낸다 [PRD 7장 2·5번]), ③ 방·대기실 변화 때. 타이머가 상태를 바꾸지는 않는다.
- 1초 알림 주기는 L과 무관하다. 수용 기준 3은 알림이 아니라 `sync` 응답으로 검사한다.

### 1.3 boundary

```
src/api/
  types.ts      계약 타입. 다른 파일에 의존하지 않는다
  errors.ts     ApiError 클래스
  index.ts      접근자 getGameApi(), 계약 타입 다시 내보내기. fake를 import하는 유일한 바깥 파일
  dev.ts        개발용 지연 설정(0·1·3초) 읽기·쓰기. M3·M4에서 지운다
  fake/
    server.ts   FakeServer: 방·사용자·전투 기록, clientFor(userId): GameApi
    clock.ts    Clock, systemClock, ManualClock
    fog.ts      진영별 걸러내기: 내 부대 조립, 적 갱신, 접촉 장부, 사건 걸러내기
    sim.ts      BattleSim 인터페이스 + ScriptedSim
    script.ts   각본 데이터
    seed.ts     가짜 카탈로그, 전장, 순위표, 방
    model.ts    안쪽 타입(Match, Truth 등)
    *.test.ts
```

- **사용자에 묶인 인스턴스**: `FakeServer.clientFor(userId)`가 그 사용자의 `GameApi`를 준다. 실제 서비스의 "로그인 토큰을 가진 HTTP 클라이언트"에 대응한다 [PRD 10장 "모든 요청은 로그인 토큰을 검증"]. 진영은 서버가 사용자로부터 정하므로 화면은 상대 진영을 요청할 방법이 없다. 테스트는 한 서버에서 두 사용자의 클라이언트를 얻어 양쪽 시야를 검사한다.
- **접근자**: `getGameApi()`는 처음 불릴 때 `FakeServer`를 하나 만들고 지금 사용자의 클라이언트를 돌려준다. 서버 쪽 렌더링에서 불리면 던진다(`typeof window === "undefined"`). 요청들이 가짜 서버 하나를 같이 쓰게 되는 사고를 막는다(inferred).
- **직접 열기**: 가짜 서버는 메모리에만 있어 새로 고치면 비워진다. `/battle`을 주소로 바로 열어도 동작하도록 `seed.ts`가 각본 전투 하나(`matchId = "demo"`)와 가짜 방들을 미리 넣는다. #25가 로비 없이 개발할 수 있다(inferred).
- **import 경계 강제** (host 결정 4): `eslint.config.mjs`에 ESLint 기본 규칙 `no-restricted-imports`를 건다.
  - 대상: 모든 파일. 예외: `src/api/**`. 금지 패턴: `@/api/fake`, `@/api/fake/**`, `**/api/fake`, `**/api/fake/**`.
  - "화면 폴더 목록"이 아니라 "`src/api` 밖 전부"로 건다. 나중에 `src/hooks` 같은 폴더가 생겨도 빠지지 않는다.
  - #24의 엔진 모듈도 같은 규칙에 패턴만 더하면 된다.
  - 다른 방법: `eslint-plugin-import`의 `import/no-restricted-paths`. 실제 파일 경로로 판정해 더 엄밀하고, 이미 잠금 파일에 있다 [package-lock.json:3768]. 기본 규칙으로 부족하면(예: 별칭이 늘어날 때) 이쪽으로 바꾼다. 새 의존성은 필요 없다.
- `src/messages/ko.ts`는 #23에서 건드리지 않는다. 오류 문구는 그 오류를 보여 주는 화면 이슈가 코드별로 더한다. 주의: `ko`에 최상위 키를 더하면 `ScreenKey`에 섞인다 [src/routes.ts:3]. 그때 `Exclude` 목록도 같이 고쳐야 한다.

### 1.4 candidates

**(가) 인터페이스 모양**

| 후보 | 장점 | 걸리는 점 | 판정 |
| --- | --- | --- | --- |
| A. 끝점마다 async 메서드 | 호출마다 요청·응답 타입이 붙는다. PRD 10장 표와 1:1이라 대조하기 쉽다. 가짜 구현과 HTTP 구현이 같은 인터페이스를 구현한다. React 없이 테스트한다 | 메서드가 서른 개쯤 된다. 끝점을 더하면 인터페이스와 구현을 같이 고친다 | **채택** (host 결정 1) |
| B. 범용 `request(route, body)` | 전송 지점이 하나라 지연·기록·재시도를 한 곳에 건다 | 호출부가 문자열 경로에 기댄다. 공개 읽기는 실제로 함수가 아니라 Supabase 직접 읽기라 "경로"가 거짓이 된다. `onNotify`가 들어맞지 않는다 | 기각. HTTP 구현 안쪽의 도우미로는 쓸 수 있다 |
| C. React 훅(`useSync` 등) | 로딩·오류·폴링을 화면마다 다시 짜지 않는다 | 계약이 React에 묶인다. PixiJS 렌더러, 리플레이, 안개 테스트가 훅 밖에서 부른다. 가짜 시계를 넣기 어렵다 | 기각. 훅은 A 위에 얹는 화면 쪽 층으로 #26에서 만든다(폴링 + 알림 → `sync` 하나) |

**(나) 진영별 걸러내기를 어디서 하나**

| 후보 | 방식 | 장점 | 걸리는 점 | 판정 |
| --- | --- | --- | --- | --- |
| F1. 가짜 서버 안의 필터 함수 | `fog.ts`의 순수 함수가 전체 상태에서 필요한 필드만 골라 **새 객체를 조립** | 허용 목록이라 엔진에 필드가 늘어도 기본값이 "안 나감"이다. 접촉 장부·잔상처럼 상태가 필요한 일도 한곳에 있다. 함수 하나를 단위 테스트한다 | 전투 정보를 내는 길이 모두 이 함수를 거치는지는 구조로 지켜야 한다 | **채택** |
| F2. 응답 직렬화 단계 | 메서드는 전체 객체를 돌려주고, 내보낼 때 진영에 따라 필드를 지운다 | 모든 끝점이 지나는 한 지점 | 지우는 방식이라 새 필드가 기본으로 샌다. 접촉 번호 발급과 잔상은 직렬화가 할 일이 아니다. 적 갱신 주기(지난 응답 유지)를 넣을 자리가 없다 | 기각. 단, 경계에서 JSON 복제는 한다(아래) |
| F3. 엔진이 진영별 시야를 낸다 | `BattleSim`이 `viewFor(side)`를 제공 | M2의 Rust 코어가 시야를 맡을 때의 모양과 가깝다. 외부 AI 상황 보고와 같은 출처 | #24의 데모 엔진 이식이 응답 계약에 묶인다. 엔진을 바꿀 때마다(#24, M2) 걸러내기를 다시 검증해야 한다 | 지금은 기각. M2에서 코어로 옮길 수 있다 |

F1에 더하는 것 두 가지다.
- 전투 정보를 내는 메서드(`sync`, `submitDeploy`, `control`의 응답, 알림)는 `fog.ts`가 만든 값만 돌려준다. `server.ts`가 `sim.truth()`에서 응답 필드를 직접 꺼내는 코드는 검토에서 막는다.
- 클라이언트 경계에서 응답을 `JSON.parse(JSON.stringify(x))`로 복제한다. 걸러내기가 아니라 방어다. 화면이 응답을 고쳐도 서버 상태가 바뀌지 않고, JSON으로 못 가는 값이 계약에 섞이면 바로 드러난다.
- #24에서 외부 AI에 보낼 상황 보고도 `fog.ts`의 결과에서 만든다(AI-6). 걸러내는 곳이 둘이 되면 한쪽이 샌다.

### 1.5 decomposition

구현자는 한 명이고 testing_mode는 test_first다. 단계마다 실패하는 테스트를 먼저 쓴다.

| 단계 | 내용 | 먼저 끝나야 하는 것 | 비고 |
| --- | --- | --- | --- |
| S0 | lint 경계 규칙과 그 테스트 | — | 독립. 가장 먼저 해도 된다 |
| S1 | `types.ts`, `errors.ts`, 타입 수준 테스트 | — | **모든 단계가 기다린다** |
| — | **host 계약 검토** | S0, S1 | 여기서 지시서를 나누기를 권장 |
| S2 | `clock.ts`, `Notifier` | S1 | 독립 |
| S3 | `sim.ts`(`BattleSim`, `ScriptedSim`), `script.ts`, 각본 점검 테스트 | S1 | S2와 독립 |
| S4 | `fog.ts`와 단위 테스트 | S1, S3 | — |
| S5 | `FakeServer` 전투 경로: `sync`, 명령, `control`, 기권, 지연. 안개·지연 테스트 | S2, S3, S4 | — |
| S6 | `FakeServer` 전투 전 경로: 방, 대기열, 편성, 배치 | S1, S2 | S3~S5와 독립이나 전투 기록을 같이 쓴다 |
| S7 | 계정·키, 공개 읽기, `seed.ts` | S1 | 독립 |
| S8 | `index.ts`, `dev.ts` | S5, S6, S7 | — |

- **공유 가변 상태**: `Match` 기록(S5와 S6이 같이 쓴다)과 `types.ts`(전부가 기댄다). 구현자가 한 명이므로 S5 → S6 순서로 하면 충돌이 없다. `types.ts`는 host 검토 뒤에는 필드 추가만 한다.
- **나누는 이유**: 계약(S1)은 화면 이슈 열 개가 기대므로 나중에 고치기 비싸고, 가짜 서버(S2~S8)는 M3·M4에서 걷어낼 코드라 싸다 [PRD 13장 "걷어낸다"]. 비싼 쪽을 먼저, 따로 검토한다.
- **분량**(guess): 계약 약 350줄, 가짜 서버 약 900줄, 테스트 약 600줄. `server.ts`가 300줄을 넘으면 방·전투 전 경로를 `fake/rooms.ts`로 떼는 것이 책임 경계에 맞는다.
- #23의 범위에 대한 host 판단이 필요하다(**Q7**): 이슈 본문이 꼽은 메서드는 16개이고, 위 인터페이스는 이웃 이슈가 필요로 하는 것까지 32개다.

---

## 2. 각본 전투

#24 전까지 쓸 `ScriptedSim`의 최소 내용이다. 목적은 둘이다. 안개 테스트가 헛돌지 않게 하는 것과, #25가 움직이는 `sync` 응답을 받아 보게 하는 것.

**`BattleSim` (가짜 서버 안쪽 인터페이스, #24와 M2가 구현을 바꾸는 자리)**

```ts
interface BattleSim {
  readonly time: GameMinute;
  step(): void;                                             // 게임 1분
  apply(side: Side, cmd: Command | ControlChange): CommandRejectReason | null;
  truth(): Truth;       // 양측 부대 전체, seen[side]: 부대→포착 수준, visible[side]: 관측 칸, 목표, 손실, 새 사건
  ended(): EndReason | null;
}
```

**각본**

- 전장: 44×30 평지에 목표 지점 둘. 지형 규칙 없음. 전투 길이 180분(×1에서 현실 3분).
- 포착 규칙은 데모를 줄인 것이다: 거리 1 이하면 식별, 관측 거리 안이면 미식별, 관측자가 정찰이거나 관측 거리의 절반 안이면 식별. 시선·지형·날씨·은폐는 없다 [EO-wf2-R1-r2 "포착_단계_미식별_식별"]. 포착을 표로 적지 않고 이동에서 계산하게 해야, 테스트가 응답을 "전체 상태에서 다시 계산한 값"과 대조할 수 있다.
- 이동: 각본 부대는 정해진 칸 목록을 따라가고, 플레이어의 이동 명령은 직선으로 몇 분에 한 칸씩 따른다. 교전은 각본에 적힌 시각에 병력·사기를 깎는다. 난수는 쓰지 않는다.

| 부대 | 역할 |
| --- | --- |
| 공격측 A1·A2(보병), A3(정찰), A4(포병) | A3가 다가가며 식별을 만든다. A4는 사격 요청 명령의 대상 |
| 방어측 D1(보병) | 아래 시간표의 주인공 |
| 방어측 D2(보병) | 인접해서 바로 식별되고, 보이는 가운데 와해된다 |
| 방어측 D3(포병, 후방) | **끝까지 포착되지 않는다**. "포착되지 않은 적이 응답에 없다"를 증명할 대상 |
| 방어측 D4(보병) | 한 번 보인 뒤 멀리 물러나 잔상이 90분 규칙으로 사라진다 |

| 게임 시각 | 공격측이 보는 것 | 확인하는 전환 |
| --- | --- | --- |
| 0~9 | 적 없음 | 빈 응답 |
| 10 | D1 미식별 | 미포착 → 미식별 |
| 20 | D1 식별(A3 접근) | 미식별 → 식별, 번호 유지 |
| 30 | D1 물러남 → 잔상 | 식별 → 잔상(칸과 시각만) |
| 40 | D1 다른 곳에서 미식별 | 재포착은 새 번호, 옛 잔상은 남아 있음 |
| 45 | A1이 잔상 칸을 관측 | 잔상 삭제(그 칸이 다시 시야에 들어옴) |
| 50 | D2 인접 → 식별, 교전 사건 | 바로 식별, 사건 걸러내기 |
| 60 | D2 와해(관측 중) | 접촉 삭제, 잔상 없음 |
| 15 → 105 | D4 잔상이 90분 뒤 사라짐 | 잔상 만료 |
| 70 | 목표 지점 점령 | 점수, 목표 사건 |
| 180 | 종료 | `phase: "ended"`, 결과 |

- 방어측 시야에도 같은 종류의 전환이 적어도 한 번씩 있게 한다(공격측 A4는 끝까지 보이지 않는다). 걸러내기가 한 진영에만 맞게 짜인 것을 잡는다.
- **각본 점검 테스트**를 따로 둔다: `ScriptedSim`을 끝까지 돌려 위 전환이 진영마다 실제로 일어나는지 확인한다. 각본을 고치다 전환이 빠지면 안개 테스트가 조용히 약해지는 것을 막는다.
- 배치 단계는 각본이 아니라 실제 경로(S6)로 간다. 미리 넣은 `demo` 전투만 배치를 건너뛰고 전투에서 시작한다.

---

## 3. 계약과 호환

| 바뀌는 때 | 바뀌는 곳 | `GameApi`가 그대로인가 | 조건 |
| --- | --- | --- | --- |
| #24 데모 엔진 | `ScriptedSim` → 데모 엔진을 감싼 `BattleSim` 구현 | 그대로 | 데모 엔진이 `truth()`의 `seen[side]`와 관측 칸을 낸다(데모에 `seen[S]`, `vis[S]`가 있다) [EO-wf2-R1-r2 "시야_판정_및_정찰"]. `OwnUnit`에 필드가 늘 수 있다(추가는 호환) |
| M2 WASM 코어 | `BattleSim` 구현 | 그대로 | 게임 시각이 정수 분이고 응답이 JSON이라 고정소수점 코어와 맞는다 [#14]. 접촉 번호 발급이 결정적이어야 한다(일련번호라 충족) |
| M3·M4 실제 API | `src/api/index.ts`가 HTTP 구현을 고른다. `fake/`와 `dev.ts`를 지운다 | 그대로 | 아래 "가짜가 진짜보다 너그러운 곳"을 화면이 기대지 않아야 한다 |

**가짜가 진짜보다 너그러운 곳** — 화면이 기대면 M3·M4에서 깨진다. 화면 이슈 지시서에 넣을 것.

1. 알림은 힌트다. 실제 채널은 알림을 빠뜨릴 수 있고 재접속도 있다(BT-7). 전투 화면은 알림이 없어도 1~2초마다 `sync`를 부른다 [PRD 7장 2번].
2. 쓰고 바로 읽으면 가짜는 늘 최신이다. 실제 공개 읽기(Supabase)는 늦을 수 있다. 화면은 쓰기 응답(`Room` 등)을 쓰고, 바로 뒤의 목록 읽기에 기대지 않는다.
3. 가짜는 실패하지 않는다. 실제는 `unavailable`, `rate_limited`, `unauthenticated`가 난다. 화면은 모든 호출의 거부를 처리한다. 테스트용으로 `FakeServer`에 "다음 호출 실패" 주입구를 둘지는 #36 전에 정한다(지금은 넣지 않는다).
4. M1·M2에서는 전체 전투 상태가 브라우저 메모리에 있다. 안개는 흉내일 뿐 보안이 아니다. 실제 보호는 M4의 서버 걸러내기다 [PRD 14장 "다음 단계로 넘긴 것"].

**실제 서버가 따라야 하는 것** — 이 계약이 서버에 요구하는 상태다. M3·M4 설계에 넘긴다.

- 진영별 접촉 장부와 잔상을 스냅샷에 담는다(데모의 `mem[S]` 자리).
- 처리한 `CommandId`를 기억해 중복을 거른다(`commands` 테이블의 유일 키로 가능, inferred).
- 사건에 일련번호를 매기고 `since` 뒤의 것만 준다.

**이 계획이 풀지 않은 경계**: 리플레이 **재생**이다. #34는 "리플레이 응답을 데모 엔진으로 재생"한다고 하지만 화면은 엔진을 import할 수 없다 [#34, #23 공통]. `replay()`는 자료만 준다. 재생기를 화면에 어떤 인터페이스로 내놓을지는 #24의 설계에서 정해야 한다(**Q8**).

---

## 4. 실패 경우

원칙은 세 가지다.
- 호출 자체가 안 되는 것은 `ApiError`를 던진다(거부된 Promise). 화면은 `code`로 가르고 문구는 `ko.ts`에서 찾는다.
- 명령 하나하나의 거부는 오류가 아니라 **자료**다(`acks`, `command_failed` 사건). 여러 명령 가운데 하나가 틀려도 `sync`는 성공한다.
- 오류와 거부 사유는 **그 진영이 아는 것만으로** 정한다 [PRD 12장 "안개 보호: 오류 메시지 어디에도 없음"].

| 경우 | 인터페이스가 내는 것 |
| --- | --- |
| 형식이 틀린 요청(좌표가 지도 밖, 빈 id) | `ApiError("invalid_request")` |
| 로그인 없이 호출 | `ApiError("unauthenticated")`. 공개 읽기(`maps`, `catalog`, `leaderboard`)는 예외 [#33] |
| 없는 방, 틀린 방 코드 | `ApiError("room_not_found")` |
| 세 번째 참가자 | `ApiError("room_full")` [#30 MM-5] |
| 이미 시작한 방에 들어가기 | `ApiError("room_closed")` |
| 없는 전투 | `ApiError("match_not_found")` |
| 참가자가 아닌 전투 | `ApiError("match_not_found")`. `forbidden`으로 가르면 전투가 있다는 사실이 샌다(inferred) |
| 크레딧·보유 상한 초과 | `ApiError("invalid_loadout", "credit_exceeded" | "cap_exceeded" | "unknown_unit" | "league_fixed")` [#31] |
| 순위전에서 외부 AI | `ApiError("external_ai_not_allowed")` [#28, AI-8] |
| 키 없이 외부 AI로 편성 완료 | `ApiError("key_missing")` [#9] |
| 상대 차례에 배치, 구역 밖 배치 | `ApiError("not_your_turn")`, `ApiError("invalid_deploy", "out_of_zone" | "occupied" | "unknown_unit")` |
| 단계에 맞지 않는 호출(전투 중 편성 제출) | `ApiError("wrong_phase")` |
| 배치 제한 5분 초과 | 오류 아님. 서버가 남은 부대를 자동 배치하고 다음 단계로 넘긴다. 다음 `sync`의 `phase`가 바뀐다 [#10] |
| 잘못된 명령(남의 부대, 병과에 안 맞음, 사거리 밖) | `acks`에 `{ accepted: false, reason }`. 나머지 명령은 접수 |
| 보이지 않는 적·없는 접촉 번호·끝난 접촉 번호를 공격 | 셋 다 `reason: "target_not_visible"`. 구별하면 숨은 부대의 존재가 샌다 |
| 접수 뒤 반영 시각에 못 쓰게 된 명령(부대 와해, 대상 놓침) | 반영하지 않고 사건 `command_failed` |
| 같은 `CommandId`를 다시 보냄 | 처음과 같은 `ack`. 한 번만 반영 |
| 끝난 전투에 `sync` | 오류 아님. `EndedSync`. 요청에 실은 명령은 `reason: "match_ended"` |
| 끝난 전투에 `control`, `submitDeploy`, `resign` | `ApiError("match_ended")` |
| 지연 중 기권 | 기권은 바로 처리한다. 반영 시각이 기권보다 이른 명령은 먼저 반영하고, 나머지 대기 명령은 버린다. 다음 `sync`는 `EndedSync`이고 `pending`은 없다. 양 진영에 알림 |
| 끝나지 않은 전투의 리플레이 | `ApiError("replay_not_ready")` [PRD 9장 "전투 종료 뒤 공개"] |
| 대전에서 배속·일시정지 | `ApiError("forbidden")` [#10] |
| 구독 해제 | `Unsubscribe`를 부르면 그 뒤 콜백이 불리지 않는다. 이미 잡힌 타이머가 있어도 마찬가지. 두 번 불러도 된다 |
| 콜백 안에서 `sync`나 구독 해제를 부름 | 된다. 콜백은 API 호출 안에서 동기로 불리지 않고 시계의 타이머로만 불린다. 콜백이 던져도 다른 구독자와 서버 상태는 그대로다 |
| 전투가 끝난 뒤 구독 | 구독은 되고 알림은 오지 않는다. 1초 타이머는 전투가 끝나면 멈춘다 |
| 표시 이름 중복·길이 | `ApiError("name_taken")`, `ApiError("name_invalid")` [#29] |
| 키 등록 | 성공하면 `void`. 키 값은 서버 상태, 응답, 오류 `detail`, 브라우저 저장소 어디에도 두지 않는다 [#29, PRD 12장] |

연결 끊김 3분과 몰수패는 M1에서 흉내 내지 않는다. `MatchResult`의 종료 사유에 `forfeit`, `void`만 둔다 [#10](inferred: M1 수용 기준에 없다).

---

## 5. 검증 계획

testing_mode: **test_first**. 구현자는 단계마다 실패하는 테스트의 출력(빨강)을 먼저 남기고, 구현 뒤의 통과 출력(초록)을 남긴다. 테스트는 모두 `src/` 아래에 둔다(`npm run test`가 `vitest run src`다) [package.json].

| 수용 기준 | 테스트 | 무엇을 보이나 | 파일 |
| --- | --- | --- | --- |
| 1. 타입과 가짜 서버의 단위 테스트 | 타입 수준 테스트 | 미식별 적·잔상에 `branch`, `strengthApprox`, `name`, `unitId`를 넣으면 컴파일 실패(`// @ts-expect-error`). `UnitId`를 `ContactId` 자리에 넣으면 실패. `npm run typecheck`가 검사한다 | `src/api/types.test.ts` |
| | 가짜 서버 단위 테스트 | 방 만들기·들어가기·세 번째 거부·없는 방, 편성 검증(크레딧 1.3배, 상한), 배치 순서, 명령 중복, `control`, 기권, 키가 응답에 없음, 구독과 해제 | `src/api/fake/server.test.ts` |
| | 걸러내기 단위 테스트 | 접촉 번호 발급·유지·폐기, 잔상 생성과 두 가지 삭제 규칙 | `src/api/fake/fog.test.ts` |
| | 각본 점검 | 2장의 전환이 진영마다 실제로 일어난다 | `src/api/fake/sim.test.ts` |
| 2. 안개 테스트 | 전투 끝까지 돌리며 매 응답 검사 | 아래 "안개 테스트의 검사 항목" | `src/api/fake/fog.e2e.test.ts` |
| 3. 지연 설정 | L ∈ {0, 1, 3}에 같은 테스트를 돌린다 | 아래 "지연 테스트의 검사 항목" | `src/api/fake/delay.test.ts` |
| 4. import 경계 | ESLint를 코드로 불러 가짜 파일을 검사 | `app/battle/page.tsx`와 `src/components/X.tsx`로 이름 붙인 코드가 `@/api/fake/server`와 `../../src/api/fake/server`를 import하면 규칙 오류. `src/api/index.ts`는 통과. `@/api`는 어디서나 통과 | `src/api/boundary.test.ts` |
| 저장소 검사 다섯 개 | `npm run typecheck`, `lint`, `test`, `engines`, `e2e` | 모두 통과. #23은 화면을 고치지 않으므로 e2e는 기존 것 그대로다 | `.routing/repo_checks.json` |

**안개 테스트의 검사 항목** — `ManualClock`으로 각본 전투를 처음부터 끝까지 돌린다. 현실 500 ms씩 나아가며 두 진영이 번갈아 `sync`를 부르고, 중간에 이동·공격·사격 요청 명령도 몇 개 낸다. L=0과 L=1에서 각각 돌린다. 테스트가 `simFactory`로 넣은 `ScriptedSim`을 쥐고 있어 전체 상태를 직접 읽는다(가짜 서버에 들여다보는 구멍을 내지 않는다).

1. **포착되지 않은 적이 없다**: 응답의 접촉 수가 `enemy.asOf` 시각의 `seen[side]` 크기와 같다. 접촉마다 그 칸에 그 수준으로 포착된 적이 실제로 있다.
2. **미식별에 위치 외 정보가 없다**: 실행 시점의 키가 정확히 `level`, `contactId`, `hex`다(Q1에서 A안이면 `level`, `hex`). 식별과 잔상도 키 집합이 정확히 맞는다.
3. **문자열 훑기**: `JSON.stringify(응답)`에 상대 부대의 id, 이름, 부대 종류 id가 하나도 없다. 식별한 적도 마찬가지다. 타입이 놓친 누설(사건 문구, 오류 `detail`, 깊은 필드)을 잡는다.
4. D3(공격측 시야)와 A4(방어측 시야)는 어느 응답에도 없다.
5. 접촉 번호가 부대 id와 같지 않고, 한 번 끝난 번호가 다시 나오지 않는다. 재포착은 새 번호다.
6. 잔상의 칸은 그 접촉을 마지막으로 본 응답의 칸이고, 시야 밖에서 움직여도 따라가지 않는다.
7. 사건에 적의 id·병과가 없고, 내 시야 밖에서 일어난 적끼리의 사건이 없다.
8. 숨은 부대의 id를 `ContactId`로 꾸며 공격하면 아무 문자열이나 넣었을 때와 같은 `ack`가 온다.
9. 배치 단계: 공격측의 `sync`와 `submitDeploy` 응답에 방어측 부대가 없다(3번의 문자열 훑기 포함) [#32의 수용 기준을 미리 깐다].
10. **헛돌지 않음**: 돌리는 동안 미식별, 식별, 잔상, 잔상 삭제, 새 번호 재포착을 각각 한 번 이상 보았다. 못 보았으면 실패.

빨강의 증거: `fog.ts` 자리에 "전체 부대를 그대로 내보내는" 임시 구현을 두고 1~4번이 실패하는 출력을 남긴다. 테스트가 누설을 실제로 잡는다는 것을 보인다.

**지연 테스트의 검사 항목** (L마다)

1. 시각 T에 이동 명령을 낸다. `ack.appliesInMs === L*1000`.
2. T + L초 − 1 ms의 `sync`: 부대 명령이 그대로고 `pending`에 그 명령이 있다(L=0은 건너뜀).
3. T + L초의 `sync`: 부대 명령이 바뀌었고 `pending`이 비었다. 알림이 그 시각에 한 번 왔다.
4. 같은 `CommandId`를 다시 보내도 반영은 한 번이다. L=3에서 반영 전·후에 각각 다시 보낸다 [#26의 수용 기준을 미리 깐다].
5. 적 갱신: `enemy.asOf`와 `contacts`가 마지막 갱신 뒤 2L초 동안 그대로고, 2L초가 된 첫 `sync`에서 바뀐다. 그동안 `myUnits`는 매번 지금 상태다. L=0이면 매 `sync`에서 `enemy.ageMs === 0`.
6. `control`의 지휘 방식 변경이 L초 뒤에 `command.setup`에 보인다. 배속·일시정지는 바로 보인다.
7. 도중에 L을 1 → 3으로 바꾸면 그 뒤에 낸 명령부터 3초가 걸린다. 이미 대기 중인 명령의 반영 시각은 그대로다.

**task-verifier에게 넘길 확인**: 계약 타입이 1.1과 일치하는가, `server.ts`가 `truth()`에서 응답 필드를 직접 꺼내는 곳이 없는가, `fake/` 안에 `Date.now`·`Math.random`·전역 `setTimeout` 직접 호출이 없는가(`clock.ts`의 시스템 시계 제외), 빨강 출력이 실제 실패인가.

---

## 6. 롤아웃·복구

- 배포 없음. `m1/integration`으로 가는 PR 하나(또는 지시서 ①과 ②로 둘)다. push와 PR은 host가 권한 안에서 한다.
- 이 변경은 새 파일(`src/api/**`)과 `eslint.config.mjs` 한 군데 수정이다. 기존 화면은 `src/api`를 import하지 않는다. 병합 직후에는 실행 중 동작이 바뀌지 않는다(inferred: 기존 e2e가 그대로 통과해야 한다).
- 되돌리기: 병합 커밋을 `git revert`한다. 데이터 이전이 없고 서버 상태가 없다. 브라우저에 남는 것은 `dev.ts`의 지연 설정 키 하나이며, 남아도 해가 없다.
- **되돌리기가 싸지 않게 되는 때**: #25, #29, #35가 `@/api`를 쓰기 시작한 뒤다. 그 뒤로는 계약을 되돌리는 대신 고쳐 나간다. 그래서 그 이슈들을 시작하기 전에 계약 검토(S1 뒤)를 끝낸다.
- 계약을 고쳐야 할 때: 필드·메서드 추가는 그냥 한다. 이름 변경과 삭제는 쓰는 화면을 `tsc`로 찾아 같은 PR에서 고친다.

---

## 7. 영향받는 핵심 경계

| # | 경계 | 파일 | 누가 기대나 |
| --- | --- | --- | --- |
| 1 | 화면 ↔ `GameApi` | `src/api/index.ts`, `types.ts`, `errors.ts` | #25~#35 전부, M3·M4 |
| 2 | `GameApi` ↔ 구현(가짜, 나중에 HTTP) | `src/api/fake/server.ts` | M3·M4에서 교체 |
| 3 | 가짜 서버 ↔ 전투 엔진 | `src/api/fake/sim.ts`의 `BattleSim` | #24, M2 |
| 4 | 전체 상태 ↔ 진영 시야 (신뢰 경계) | `src/api/fake/fog.ts` | BT-3, AI-6, #24의 외부 AI 상황 보고, M4의 서버 걸러내기 |
| 5 | 가짜 서버 ↔ 시계 | `src/api/fake/clock.ts` | 모든 테스트, #26의 지연 e2e |
| 6 | 가짜 서버 ↔ 구독자 | `Notifier` | #26, #30, M4의 Realtime |
| 7 | lint 설정 ↔ 저장소 전체 | `eslint.config.mjs` | 모든 이슈, #24(엔진 패턴 추가) |
| 8 | 개발용 지연 설정 ↔ 브라우저 저장소 | `src/api/dev.ts` | #26 e2e, #36 점검 |
| 9 | Next.js 서버 렌더링 ↔ 브라우저 전용 접근자 | `src/api/index.ts` | 모든 화면(클라이언트 컴포넌트에서만 부른다) |
| 10 | 오류·거부 코드 ↔ 한국어 문구 | `src/messages/ko.ts`, `src/routes.ts:3` | 화면 이슈(#23은 건드리지 않음) |
| 11 | 리플레이 자료 ↔ 재생 엔진 | `Replay` 타입 | #24, #34 (Q8) |
| 12 | 키 입력 ↔ 보관 | `putKey` | #28, #29, M5 |
| 13 | 테스트 위치 ↔ CI | `package.json`의 `vitest run src` | 테스트는 `src/` 아래에만 |

---

## 되돌리기 비싼 결정

나중에 바꾸면 화면을 다시 짜야 하는 것들이다. 계약 검토에서 하나씩 확인하기를 권한다.

1. **평평한 인터페이스 하나, 사용자에 묶인 인스턴스, 브라우저 전용 접근자.** 진영을 인자로 받지 않는다(연습전의 `as`만 예외).
2. **`sync`가 전투의 모든 단계(편성, 배치, 전투, 종료)에서 유일한 상태 읽기**이고 `phase`로 가른다.
3. **알림은 내용 없는 힌트**이고 콜백에 인자가 없다. 화면은 알림 없이도 주기적으로 `sync`를 부른다.
4. **적의 표현**: `level` 판별 유니온, 부대 id 없음, 한 번의 포착 동안만 유효한 `ContactId`, 잔상은 칸과 시각만(Q1, Q2에 달려 있다).
5. **명령은 부대 하나에 하나**이고 화면이 만든 `CommandId`로 중복을 거른다. 공격 대상은 `ContactId`다.
6. **명령 거부는 자료, 호출 실패는 던지는 `ApiError`**. 코드 문자열이 화면의 분기와 문구 키가 된다.
7. **시간 표현**: 게임 시각은 정수 분, 현실 시간은 상대 밀리초(`appliesInMs`, `ageMs`, `remainingMs`). 절대 시각을 주지 않는다.
8. **좌표** `{q, r}`와 칸 번호 `r*44+q`.
9. **사건은 일련번호와 `since` 커서**로 이어 받는다.
10. **진영 이름** `attacker`/`defender`, 전투 종류·병과·진영 코드 문자열.
11. **배속·일시정지를 `control`에 싣는다**(Q3).
12. **요청·응답은 JSON으로 왕복 가능한 값만.**
13. **지연의 뜻**: 명령 지연은 현실 시간 기준, 적 정보는 `sync` 때 2L초가 지났으면 갱신. 화면의 "명령 대기 막대"와 "마지막 N초 전"이 이 뜻에 기댄다.

싸게 바꿀 수 있는 것: 가짜 서버 안쪽 전부, 각본, 파일 배치, lint 규칙의 종류, `OwnUnit`과 `MatchResult` 등의 필드 추가, 메서드 추가.

## 열린 질문

사용자가 정할 것(제품 의도)과 host가 정할 것(범위)을 나눴다. 계획은 모두 권장안으로 썼다.

**사용자**

- **Q1. 미식별 적에 접촉 번호를 실어도 되는가.** 이슈 #23은 "위치와 미식별 말고 다른 필드가 없어야 한다"고 한다.
  - 권장(B): 싣는다. 번호는 병과·병력·이름 같은 속성을 담지 않고, 포착이 끊기면 폐기되어 추적에 쓸 수 없다. 공격 대상 지정과 0.3초 이어 그리기에 필요하다.
  - 대안(A): 싣지 않는다. 미식별 적은 `level`과 `hex`뿐이다. 공격은 칸으로 지정하고 서버가 "마지막으로 보낸 응답에서 그 칸에 있던 적"으로 푼다. 한 칸에 적이 둘이면 서버가 고른다. 렌더러는 가까운 위치끼리 짝지어 이어 그린다. 글자 그대로의 뜻에 맞지만 화면과 서버가 더 복잡해진다.
- **Q2. 잔상 삭제 규칙을 데모와 다르게 할 것인가.** 데모는 ① 적이 와해되면, ② 90분이 지나면, ③ 그 칸이 다시 시야에 들어오면 잔상을 지운다. 또 재포착하면 옛 잔상이 사라진다 [EO-wf2-R1-r2 "잔상_mem"].
  - 권장: ②와 ③만 둔다. ①은 보지 못한 와해를 알려 주고, 재포착 때의 소멸은 "새 접촉이 그 잔상의 부대"임을 알려 준다(식별했던 부대라면 병과가 샌다). 와해를 직접 본 경우는 접촉이 사라지므로 잔상이 생기지 않는다. #24에 "데모와 다르게 할 것"으로 넘긴다.
- **Q3. 1인 대전의 배속 변경과 일시정지를 어느 요청으로 보내나.** PRD 10장 표에 없다. BT-8, #26, #27, #28이 필요로 한다.
  - 권장: `control`에 `pace`로 싣는다. 대전에서는 거부한다. 표의 요청 수가 늘지 않는다.
- **Q9. 상대의 진영(국가)을 언제 보여 주나.** 편성 화면에서 상대가 고른 진영이 보이면 맞춤 편성을 할 수 있다.
  - 권장: 양측이 편성을 제출한 뒤(배치 시작)부터 보여 준다. 편성 내용과 지휘 방식은 끝까지 비공개다 [#28]. 초안의 `SyncBase.opponent`에는 진영이 없다. 정해지면 더한다.

**host**

- **Q4. PRD 10장 표에 없는 메서드(`room`, `openRooms`, `setReady`, `leaveRoom`, `queueStatus`, `aiLog`, `aiModels`, 편성 저장 3개, `myRecord`)를 계약에 넣나.** 권장: 넣는다. PRD가 "경로와 이름은 예시"라고 했고 [PRD 10장], 대부분 Supabase 직접 읽기에 대응한다. `setReady`와 `leaveRoom`만 실제로 새 끝점이나 Realtime presence가 필요하다(M4 설계에 넘긴다).
- **Q5. 가짜 로그인과 표시 이름을 `GameApi`에 넣나.** 실제는 게임 API가 아니라 Supabase Auth다. 권장: 넣는다. "화면은 `GameApi`만 부른다"를 지키려면 #29가 부를 곳이 여기뿐이다.
- **Q6. `visibleHexes`(관측 칸)를 `sync`에 넣나.** PRD의 "`sync` 응답에 담기는 것" 목록에 없다. 권장: 넣는다. #25의 입력이 `sync` 응답뿐인데 "관측 밖 칸은 어둡게"를 그려야 한다. 내 부대와 지형만으로 계산한 값이라 적 정보가 섞이지 않는다.
- **Q7. #23의 범위.** 권장: 계약은 32개 메서드 전부를 한 번에 정해 검토하고(지시서 ①), 가짜 동작도 #23에서 모두 만든다(지시서 ②). 이웃 이슈 다섯 개가 `types.ts`를 각자 고치면 충돌한다. 줄이려면 지시서 ②에서 `aiLog`, `aiModels`, `myRecord`, 편성 저장을 고정 자료 반환으로만 두고 동작은 #28, #31, #33에 넘긴다.
- **Q8. 리플레이 재생기의 인터페이스는 누가 정하나.** 권장: #24의 설계에서 정한다. `GameApi.replay()`는 자료만 준다.
- **Q10. 자동 매칭이 성사됐다는 알림을 어느 채널로 보내나.** PRD의 채널 셋(`match`, `room`, `lobby`)에 개인 채널이 없다. 권장: M1은 `lobby` 알림을 받고 `queueStatus()`를 읽는다. 개인 채널이 필요한지는 M6(자동 매칭)에서 정한다.
- **Q11. 날씨 종류와 `OwnUnit`의 세부 필드 이름.** 데모 엔진 코드를 옮길 때 확정된다. 권장: 지시서 ①에서는 초안대로 두고 #24에서 필드 추가로 맞춘다.
