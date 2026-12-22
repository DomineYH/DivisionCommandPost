# WO-wf47-plan-r1 계획 보고: 전투 규칙 이식(#47)

- task_id: wf-47 · role: planner · 기준 커밋 `b7907ee`(이슈 #46 작업이 든 worktree) · 작성일 2026-12-17
- 웹 브라우저 역사·군사 교육 게임 「사단 지휘소」의 설계 문서다. 군사 용어는 게임 규칙 용어다.
- 근거 표시: `파일:줄`·이슈 번호는 읽은 것, **measured**는 `/tmp/wf47-plan/`에서 잰 것(9장), **inferred**는 읽은 것에서 추론한 것, **guess**는 확인하지 못한 것이다.
- 저장소 파일은 고치지 않았다. Rust 코드는 한 줄도 돌려 보지 않았다(계획만). Rust 쪽 줄 수·시간은 모두 guess다.

## 0. 요약

1. **상태 구조는 TS의 필드 순서를 따르되, 같은 사실을 두 번 적는 필드 셋(`n`, `q`, `r`)만 뺀다.** 시각·진지·걸음은 ADR 0001의 단위(틱, 진지 분, `step_el`/`step_ticks`/`step_min`)다. 참조는 0 기반 부대 번호 `u16`과 칸 번호 `u16`, "없음"은 `Option`이다.
2. **리플레이 실행 파일은 새 크레이트 `crates/replay`(lib + bin)에 둔다.** JSON은 거기서 `serde_json`으로 읽고, 코어에는 정규 바이트로 된 `Setup`·`Input`만 넘긴다. 코어의 런타임 의존성은 그대로 `sha2` 하나다.
3. **engines 검사는 두 가지를 더한다**: `core_hashes`에 전장별 내장 AI 전투 해시 3줄, 그리고 고정 리플레이 한 건의 끝 해시(네이티브 실행 파일 = WASM `replayHash(bytes)` = 파일의 `endHash`).
4. **지시서는 셋으로 나눈다**: A 상태·저장·시야·이동·명령 → B 교전·지원·내장 AI·규칙 테스트·결정성 → C 리플레이 실행 파일·engines·통계·성능. A에서 되돌리기 비싼 것(정규 바이트, 걸음 비용 유리수)이 먼저 검토된다.
5. **TS와의 대조에 함수 단위 대조 자료를 더할 것을 권한다**(걸음 비용, 관측 거리, 전투력 비). 통계 비교는 계수 하나를 잘못 옮긴 것을 못 잡는다. #46의 `core-fixtures.test.ts` 구조를 그대로 늘리면 된다.
6. ADR은 따른다. 보완이 필요한 곳 넷을 8.3에 적었다(복원의 의미 검사, 탄약 문턱, 같은 비용 경로, 쓰이지 않는 `step_min`). 틀린 곳은 찾지 못했다.

---

## 1. design_note

### 1.1 data_shape

#### 상태 구조체 (선언 순서 = 정규 바이트 순서)

`crates/core/src/state.rs`. 정규 바이트는 ADR 결정 4의 표를 따른다(`docs/adr/0001-determinism-contract.md:241-256`).
`Side`로 색인하는 쌍은 `[T; 2]`(공격 → 방어, 개수 없음)다.

```rust
pub type UnitIx = u16;   // 0 기반. TS의 n = ix + 1
pub type Hex = u16;      // 칸 번호 r * cols + q

canon_enum! {            // 값 없는 열거형. 번호는 못 박고 새 값은 끝에만 더한다
    pub enum Phase     { Run = 0, End = 1, }
    pub enum Commander { Manual = 0, Builtin = 1, External = 2, }
}

pub enum Order {         // u8 번호 + 필드 (ADR "값 있는 열거형")
    Move   { dest: Hex },                                                  // 0
    Attack { tid: UnitIx, since: i32, on: bool, toward: Hex, ai: bool },   // 1
}

state_struct! {          // Canon(쓰기) + Decode(읽기)를 함께 만든다. 1.3 참고
    pub struct Mission { pub idx: Hex, pub delay: i32, pub left: i32, pub started: bool, pub fpf: bool,
                         pub men: Fx, pub obs: bool, pub hit: BTreeMap<UnitIx, Fx>, }
    pub struct Patrol  { pub idx: Hex, pub from: Hex, pub t0: i32, pub eta: i32, }
    pub struct Ident   { pub br: UnitKind, pub ap: i32, pub en: bool, pub mv: bool, }
    pub struct Mem     { pub idx: Hex, pub t: i32, pub ident: Option<Ident>, }   // 수준 = ident가 있으면 2, 없으면 1
    pub struct Ghost   { pub idx: Hex, pub t: i32, }
    pub struct SideState { pub nation: NationId, pub commander: Commander, pub lost: Fx, pub kills: i32, }

    pub struct Unit {
        pub id: String, pub side: Side, pub item: u8, pub name: String, pub grp: String,
        pub idx: Option<Hex>,
        pub str: Fx, pub org: Fx, pub ent: i32, pub ammo: Fx,
        pub next: Option<Hex>, pub step_el: i32, pub step_ticks: i32, pub step_min: Fx,
        pub path: Vec<Hex>, pub order: Option<Order>, pub delay: i32,
        pub emplaced: bool, pub setup_left: i32, pub mission: Option<Mission>, pub cool: i32, pub patrol: Option<Patrol>,
        pub auto: bool, pub manual: bool, pub alive: bool, pub wait: i32, pub post: Option<Hex>,
        pub fired_at: i32, pub hit_at: i32, pub fight_at: i32, pub retreat_at: i32,
        pub id_until: i32, pub reveal_until: i32, pub fpf_at: i32,
        pub lost: Fx,
    }

    pub struct State {
        pub t: i32, pub minute: i32, pub rng: Rng, pub phase: Phase,
        pub units: Vec<Unit>, pub obj_owner: Vec<Side>, pub weather: Vec<Wx>, pub wx: Wx, pub hour: u8, pub night: bool,
        pub sides: [SideState; 2],
        pub seen: [Vec<u8>; 2],                 // 부대 번호 색인. 0 못 봄, 1 미식별, 2 식별
        pub mem: [OrdMap<UnitIx, Mem>; 2],      // 삽입 순서 맵
        pub ghosts: [Vec<Ghost>; 2],
        pub vis: [Vec<bool>; 2],                // 칸 번호 색인
        pub ai_tgt: [Vec<Option<Hex>>; 2],      // 부대 번호 색인
    }
}
```

`types.ts:42-72` 대응표. "단위"가 비어 있으면 TS와 같다.

| TS 필드 (`types.ts`) | Rust | 단위·바뀐 점 | 근거 |
| --- | --- | --- | --- |
| `Unit.n` (:50) | 없음 | `units`에서의 자리 + 1. 쓰는 규칙은 내장 AI 주기 `(minute + ix + 1) % 10` 하나(`battle.ts:76`) | inferred |
| `id`, `name`, `grp` (:51) | `String` | 복원이 바이트만으로 되려면 상태에 있어야 한다. #48의 `OwnUnit`이 쓴다 | `battle.ts:100`, ADR:274 |
| `side` (:51) | `Side` | | |
| `t: UnitItem` (:51) | `item: u8` | 그 진영 편제 목록의 0 기반 번호 | ADR:252 |
| `q`, `r` (:52) | 없음 | `idx`에서 계산(`Map::row`, `idx % cols`). TS에서도 늘 `idx`와 같다(measured: 9판 전 분에서 불일치 0) | `units.ts:15` |
| `idx` (:52) | `Option<Hex>` | `-1`(놓이지 못함) = `None` | ADR R6, `battle.ts:68` |
| `str`, `org` (:53) | `Fx` | 0~100 | ADR:76 |
| `ent` (:53) | `i32` | 진지 분 0~540. 단계 = `ent / 180` | ADR:77 |
| `ammo` (:53) | `Fx` | 회 | ADR:78 |
| `nextIdx` (:54) | `next: Option<Hex>` | | ADR R6 |
| `prog`, `stepMin` (:54) | `step_el`, `step_ticks`, `step_min` | 걸음이 없으면 0, 0, 1분 | ADR:79,85-98 |
| `path` (:54) | `Vec<Hex>` | | |
| `order` (:54, :42) | `Option<Order>` | `since`는 틱. `on?`은 없으면 `false` | ADR:73 |
| `delay` (:54) | `i32` | 틱. `emp × 2` | ADR:75 |
| `emplaced`, `setupLeft`, `cool`, `wait` (:55-56) | `bool`, `i32`, `i32`, `i32` | 분·횟수 | ADR:74 |
| `mission` (:55, :43) | `Option<Mission>` | `delay`·`left`는 분, `men`·`hit` 값은 `Fx`(명), `hit`는 `BTreeMap` | ADR:80,288 |
| `patrol` (:55, :44) | `Option<Patrol>` | `t0`·`eta`는 틱(`eta = t + 거리 × 40`) | ADR:73, `orders.ts:31` |
| `auto`, `manual`, `alive` (:56) | `bool` | | |
| `post` (:56) | `Option<Hex>` | `-1` = `None` | ADR R6 |
| `firedAt` … `fpfAt` (:57) | `i32` 일곱 개 | 틱. 처음 값 −396, `id_until`·`reveal_until`은 −4 | ADR:73, `battle.ts:55` |
| `lost` (:58) | `Fx` | 명 | ADR:80 |
| `SideState` (:61) | 같은 순서 | `lost`는 `Fx` | |
| `State.t` (:65) | `i32` | 틱. 저장 시점에는 늘 `4 × minute`다(measured) | ADR:73 |
| `minute`, `rng`, `phase` (:65) | `i32`, `Rng`, `Phase` | | |
| `objOwner`, `weather`, `wx`, `hour`, `night` (:66) | 같은 순서 | `Wx`는 #46의 형(`types.rs:129-133`) | |
| `sides` (:67) | `[SideState; 2]` | | ADR:251 |
| `seen` (:70) | `[Vec<u8>; 2]` | 조회 전용이라 배열 | ADR:288 |
| `mem` (:70, :46) | `[OrdMap<UnitIx, Mem>; 2]` | 삽입 순서. `lv`와 선택 필드 넷을 `Option<Ident>` 하나로 | ADR:284-286, `vision.ts:40` |
| `ghosts` (:70) | `[Vec<Ghost>; 2]` | `t`는 틱 | |
| `vis` (:71) | `[Vec<bool>; 2]` | | ADR:260 |
| `aiTgt` (:71) | `[Vec<Option<Hex>>; 2]` | 부대 번호 색인 | ADR:288 |

`OrdMap<K, V>`는 `Vec<(K, V)>`를 감싼 새 형이다(`get`, `set`: 있으면 제자리 갱신·없으면 끝에 추가, `retain`: 순서 유지, `iter`). 40개 안팎이라 선형 탐색으로 충분하다(inferred: 판당 부대 35~40, 9장).

정규 바이트의 크기는 한 판에 약 10 KB다(guess: `vis` 2 × 1,320 + 부대 40 × 약 180 B).

#### 명령·입력·기록의 열거형과 번호

```rust
// 바깥에서 들어오는 명령 (battle.ts:25 EngineOrder). 리플레이 입력으로 정규 바이트에 든다.
pub enum Command { Move { to: Hex } /*0*/, Attack { target: String, toward: Hex } /*1*/,
                   Fire { to: Hex } /*2*/, Patrol { to: Hex } /*3*/, Stop /*4*/ }
// 리플레이 입력 하나 (src/api/types.ts:265-270). manual의 unitIds[]는 읽는 쪽이 하나씩 푼다(engineSim.ts:220-222).
pub enum Input { Order { side: Side, unit: String, cmd: Command } /*0*/, Aim { unit: String, toward: Option<Hex> } /*1*/,
                 Commander { side: Side, mode: Commander } /*2*/, Manual { unit: String, on: bool } /*3*/ }
state_struct! { pub struct TimedInput { pub at: i32, pub input: Input, } }   // 적용 순서 = Vec의 순서

canon_enum! {
    pub enum Reject { UnknownUnit = 0, NotOwn = 1, Dead = 2, NoPath = 3, CannotAttack = 4, PatrolUnavailable = 5,
                      NotArtillery = 6, Moving = 7, Emplacing = 8, NoAmmo = 9, OutOfRange = 10, TooClose = 11, }
    pub enum EndReason { Time = 0, Annihilation = 1, }
    pub enum AiReason { EvadeArtillery = 0, AdvanceArtillery = 1, FireOnGhost = 2, EvadeHq = 3, EvadeRecon = 4,
                        AdvanceRecon = 5, Patrol = 6, BreakOff = 7, Withdraw = 8, ReturnToPost = 9, FollowInfantry = 10,
                        AttackArmor = 11, AttackAdjacent = 12, RetakeObjective = 13, GoToObjective = 14, }
}
```

번호의 순서는 `battle.ts:26`, `orders.ts:8`, `types.ts:74-77`의 선언 순서다.

#### 사건·내장 AI 기록 (해시 밖)

```rust
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum AiAct { Move(Hex), Attack(UnitIx), Fire(Hex), Patrol(Hex), Stop }        // types.ts:79의 kind + to
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct AiOrder { pub minute: i32, pub unit: UnitIx, pub reason: AiReason, pub act: AiAct }
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Event { Assault { unit: UnitIx, target: UnitIx, idx: Hex }, Ambush { unit: UnitIx, target: UnitIx, idx: Hex },
                 Fire { unit: UnitIx, idx: Hex }, Retreat { unit: UnitIx, idx: Hex }, Capture { obj: u8, side: Side } }
pub struct Out { pub ai: Vec<AiOrder>, pub events: Vec<Event> }                    // Battle의 필드. State 밖
```

- 상태·난수·해시에 닿지 않는다(`types.ts:78,81`). 복원하면 비운다(`battle.ts:166`).
- `Canon`을 구현하지 않는다. JS로 넘기는 모양은 #49가 정한다.

#### 공개 API (`crates/core/src/battle.rs`, `save.rs`, `replay.rs`)

```rust
pub const RULE_VERSION: &str = "core-1";           // 열린 질문 Q1
pub const STATE_FORMAT: u16 = 1;

state_struct! {
    pub struct SideSetup { pub nation: NationId, pub commander: Commander, }
    pub struct UnitSetup { pub id: String, pub side: Side, pub item: u8, pub name: String, pub grp: String, pub idx: Option<Hex>, }
    pub struct Setup { pub map: MapId, pub seed: u32, pub sides: [SideSetup; 2], pub units: Vec<UnitSetup>, }   // battle.ts:18-23
}

impl Battle {
    pub fn new(data: &'static DataSet, setup: &Setup) -> Result<Battle, SetupError>;   // createBattle: newGame + start
    pub fn minute(&self) -> i32;
    pub fn step(&mut self);                         // 4틱 + 분 처리. 끝난 전투에서는 아무 일도 하지 않는다
    pub fn check(&self, side: Side, unit: &str, c: &Command) -> Option<Reject>;        // 상태·난수를 건드리지 않는다
    pub fn apply(&mut self, side: Side, unit: &str, c: &Command) -> Option<Reject>;
    pub fn aim(&mut self, unit: &str, toward: Option<Hex>) -> bool;
    pub fn set_commander(&mut self, side: Side, mode: Commander);
    pub fn set_manual(&mut self, unit: &str, on: bool);
    pub fn feed(&mut self, input: &Input);          // 위 넷 가운데 하나를 부른다 (engineSim.ts:205-223)
    pub fn take_ai_orders(&mut self) -> Vec<AiOrder>;                                  // 내장 AI 명령 꺼내기
    pub fn take_events(&mut self) -> Vec<Event>;
    pub fn ended(&self) -> Option<EndReason>;
    pub fn score(&self) -> [i32; 2];
    pub fn save(&self) -> Vec<u8>;                  // 머리 + 본문 (ADR:263-272)
    pub fn restore(data: &'static DataSet, bytes: &[u8]) -> Result<Battle, RestoreError>;
    pub fn hash(&self) -> String;                   // sha256_hex(save())
    // #48·#49가 쓸 읽기
    pub fn state(&self) -> &State;
    pub fn map(&self) -> &Map;
    pub fn item(&self, u: UnitIx) -> &'static UnitItem;
    pub fn nation(&self, side: Side) -> &'static Nation;
    pub fn unit_ix(&self, id: &str) -> Option<UnitIx>;
}
// units.rs — 화면 값의 원본이 되는 순수 읽기
pub fn men(item: &UnitItem, str: Fx) -> i32;        // units.ts:12
pub fn moving(u: &Unit) -> bool;                    // units.ts:9
// replay.rs — JSON을 모른다
pub fn replay_end_hash(data: &'static DataSet, setup: &Setup, inputs: &[TimedInput], duration: i32) -> Result<String, ReplayError>;
pub fn replay_bytes(setup: &Setup, inputs: &[TimedInput], duration: i32) -> Vec<u8>;
pub fn replay_end_hash_from_bytes(data: &'static DataSet, bytes: &[u8]) -> Result<String, ReplayError>;
```

- 부대는 문자열 id로 받는다. `battle.test.ts:11`의 `unknown_unit`과 리플레이의 `unitId`(`src/api/types.ts:266`)를 그대로 받기 위해서다.
- `apply`는 TS처럼 `check` 결과가 `UnknownUnit`·`NotOwn`일 때만 그만두고, 그 밖에는 명령 함수를 그대로 부른다(실패한 공격이 기존 명령을 지우는 것까지, `battle.ts:117-129`).
- `replay_end_hash`의 진행 순서는 `replayPlayer.ts:8,28-48`과 같다: `at`분의 입력은 `at`분까지 진행한 상태에 넣고 다음 분으로 간다. `duration`분에서 멈춘다.
- #48이 더할 것: `State` 끝에 진영별 장부(접촉 번호 계수기, 접촉 번호표, 잔상, 본 손실). 필드를 더하면 형식 번호를 2로 올린다(ADR:268). #48이 읽을 원본은 이미 있다: `mem`(장부 사본), `seen`(그 분에 관측하던 적, 와해된 부대 포함), `Unit.lost`(손실 귀속), `vis`.
- 화면 값(`engineSim.ts:279-294`)의 계산식은 #49의 몫이다. 틱에서 바로 나온다: 다음 칸 도착 분 = `minute + max(1, ceil((step_ticks − step_el) / 4))`.

#### 계수 상수 표 (`crates/core/src/coef.rs`)

이름 붙은 `pub const` 한 파일이다. 값은 TS 그대로다. 형은 셋이다.

- **1/100 정수**(`i64`): 걸음 비용에 드는 계수. 유리수 `B`를 정확히 계산하려면 `Fx`가 아니어야 한다(ADR:87-91).
- **`Fx`**(`Fx::ratio(n, d)`): 교전·포병·정찰·내장 AI의 실수 계수.
- **정수**(`i32`): 칸, 분, 틱, 횟수, 병력·조직력 문턱.

`move.ts` (값은 1/100 단위. 분·배수는 그대로)

| 이름 | 값 | 줄 |
| --- | --- | --- |
| `HEX_MIN_AT_1KMH` | 30분 | :25 |
| `RIVER_FOOT_MIN` | 60분 | :14 |
| `ROAD_STORM`, `ROAD_RAIN`, `ROAD_SNOW`, `ROAD_NIGHT` | 70, 90, 75, 80 (`nmove`면 100) | :16 |
| `OFF_TER[기동][지형 0..2]` | 도보 `[100, 80, mtnf]` · 말 `[100, 70, 0]` · 차량 `[100, 50, 0]` · 궤도 `[100, 55, 0]` | :18 |
| `OFF_WET[기동][비, 폭우]` | 도보 `[90, 75]` · 궤도 `[80, 60]` · 차량·말 `[60, 40]` | :20 |
| `OFF_SNOW_WHEEL`, `OFF_SNOW` | 60(차량·말), 80 | :22 |
| `OFF_NIGHT_NMOVE`, `OFF_NIGHT` | 90, 67 | :23 |
| `CLIMB_FOOT`, `CLIMB_VEHICLE`, `CLIMB_ROAD` | 10, 3 (미터당), 50 | :26 |
| `STREAM_FOOT_MIN`, `STREAM_MIN` | 8분, 15분 | :27 |
| `CONTACT_MULT` | 2 | :45, :65 |
| `AMBUSH_LOSS`, `AMBUSH_LOSS_SPREAD`, `AMBUSH_ORG`, `AMBUSH_ID_MIN` | 3, 4, 18, 30분 | :60 |
| `BREAK_STR` | 12 | :74, `combat.ts:51,54,57,76`, `support.ts:39` |

`orders.ts`, `vision.ts`

| 이름 | 값 | 줄 |
| --- | --- | --- |
| `UNLIMBER_TICKS_PER_EMP` | 2틱 (= `emp × 0.5`분) | `orders.ts:10` |
| `FIRE_MIN_AMMO`, `FIRE_MIN_DIST` | 1회, 2칸 | :25 |
| `FIRE_DELAY_FPF`, `FIRE_DELAY_SEEN`, `FIRE_DELAY_BLIND` | 1, 3, 6분 | :27 |
| `FIRE_ROUNDS_FPF`, `FIRE_ROUNDS` | 4, 5분 | :27 |
| `PATROL_RANGE_REC`, `PATROL_RANGE_INF`, `PATROL_MIN_PER_HEX` | 8칸, 4칸, 10분 | :28, :31 |
| `SPOT_NIGHT`, `SPOT_MIN` | 1/2, 1칸 | `vision.ts:8` |
| `CONCEAL_ENT` | 360 진지 분(2단계) | :9, :40 |
| `EXPOSE_FIRED`, `EXPOSE_FIRED_MIN` | 3, 10분 | :10 |
| `VIS_MARGIN`, `HEIGHT_STEP_M`, `HEIGHT_MAX` | 2칸, 100 m, 2 | :17, :20, :27 |
| `GHOST_MIN` | 90분 | :33 |
| `AP_MIN`, `AP_STEP` | 50명, 100명 | :40 |
| `CONTACT_ID_MIN` | 3분 | :44 |

`combat.ts`

| 이름 | 값 | 줄 |
| --- | --- | --- |
| `EFF_BASE`, `EFF_ORG` | 0.45, 0.55 | :11 |
| `VS_HEAVY_ARMOR` | 0.75 | :16 |
| `ATK_BAD_WX` | 0.9 | :17 |
| `ARMOR_INTO_ROUGH`, `UPHILL_M`, `ATK_UPHILL`, `ATK_FROM_RIVER` | 0.8, 80 m, 0.8, 0.6 | :18-19 |
| `SUPPORT_EACH`, `SUPPORT_MAX` | 0.1, 3 | :21 |
| `DEF_TER[지형 0..3]`, `DEF_TOWN`, `DEF_ENT` | `[1, 1.3, 1.6, 0.8]`, 0.25, 0.2 | :22-23 |
| `ARMOR_VS_SOFT`, `ARMOR_VS_SOFT_DIV` | 0.55(상한 1), 8 | :24 |
| `D_MIN` | 0.05 | :25 |
| `RETREAT_FAR`, `RETREAT_DIST`, `RETREAT_ADJ`, `RETREAT_ROW`, `RETREAT_MIN` | 99, 3, 2, 0.5, 3 | :33-37 |
| `ASSAULT_K`, `ASSAULT_K_SPREAD` | 0.8, 0.4 (÷ 60) | :43 |
| `FPF_EVERY_MIN` | 20분 | :46 |
| `DEF_LOSS`, `DEF_LOSS_MIN`, `DEF_LOSS_MAX` | 7, 1, 35 | :47 |
| `ATK_LOSS`, `ATK_LOSS_MIN`, `ATK_LOSS_MAX` | 7.5, 1, 30 | :48 |
| `ASSAULT_LOSS_SCALE` | 0.6 | :47-48 |
| `DEF_ORG`, `DEF_ORG_R`, `ATK_ORG`, `ATK_ORG_R`, `R_CAP` | 10, 12, 6, 8, 3 | :47-48 |
| `ROUT_R`, `ROUT_P` | 1.8, 0.03 | :52 |
| `STAND_LOSS`, `STAND_ORG` | 1.5, 0.5 | :54 |
| `ATTACK_QUIT_ORG` | 22 | :56 |
| `SKIRMISH_K`, `SKIRMISH_ORG` | 0.15 (÷ 60), 0.5 | :59 |
| `REPLAN_MIN` | 5분 | :68 |

`support.ts`

| 이름 | 값 | 줄 |
| --- | --- | --- |
| `TGT_ART`, `TGT_ARM`, `TGT_ENT`, `TGT_MOVING`, `TGT_UNKNOWN` | 1.3, 0.5, 0.1 × 2, 0.7, 0.7 | :17 |
| `TGT_ADJ`, `TGT_OBJ`, `TGT_URGENT`, `AMMO_RESERVE` | 1.8, 1.5, 1.5, 3회 | :19, :21, :44 |
| `REVEAL_P`, `REVEAL_MIN` | 0.06, 15분 | :34 |
| `COVER_TER[지형 0..3]`, `COVER_TOWN`, `COVER_ENT`, `COVER_ARMOR`, `COVER_MOVING` | `[1, 0.9, 0.8, 1]`, 0.85, 0.12, 0.35, 1.15 | :37 |
| `SHELL_A`, `SHELL_B`, `SHELL_ROUNDS`, `SHELL_BLIND`, `SHELL_BASE`, `SHELL_SPREAD`, `SHELL_ORG` | 0.9, 0.75, 5, 0.35, 0.7, 0.6, 2.2 | :38 |
| `COOL_MIN` | 2분 | :41 |
| `PATROL_RADIUS_REC`, `PATROL_RADIUS` | 2칸, 1칸 | :51 |
| `PATROL_P_REC`, `PATROL_P`, `PATROL_P_DIST`, `PATROL_P_STEALTH`, `PATROL_P_NIGHT`, `PATROL_P_WX`, `PATROL_WX_SPOT` | 0.9, 0.7, 0.12, 0.12, 0.15, 0.1, 0.6 | :52 |
| `PATROL_ID_MIN`, `PATROL_CAUGHT_P`, `PATROL_CAUGHT_LOSS`, `PATROL_CAUGHT_ORG` | 30분, 0.2, 4, 6 | :52-53 |
| `HARSH_COLD`, `HARSH_HOT` | −8 ℃, 33 ℃ | :59 |
| `FIGHT_MIN` | 10분 | :63 |
| `REC_MOVING`, `REC_REST`, `REC_HQ`, `REC_HARSH`, `HQ_RANGE` | 2, 5, +1, −1 (÷ 60), 10칸 | :64 |
| `ENT_PER_MIN`, `ENT_ENG`, `ENT_LEVEL_MIN`, `ENT_MAX` | 1, 2, 180, 540 | :66 |

`ai.ts`, `battle.ts`, `units.ts`

| 이름 | 값 | 줄 |
| --- | --- | --- |
| `FREE_NEAR` | 6칸 | `ai.ts:18` |
| `ASSIGN_VP`, `ASSIGN_DIST`, `ASSIGN_CNT` | 30, 5, 25 (10을 곱한 정수) | :30 |
| `SEEN_ORG`, `SEEN_ENT` | 100, 360 진지 분 | :40 |
| `THR_ATK`, `THR_DEF` | 0.85, 1.25 | :53 |
| `NIGHT_STRONG`, `NIGHT_WEAK` | 1.1, 0.85 | :53 |
| `THR_NIGHT_STRONG`, `THR_NIGHT_WEAK`, `THR_DAY_STRONG` | 0.75, 1.15, 1.15 | :53 |
| `THR_WAIT`, `THR_MIN` | 0.1, 0.5 | :54 |
| `EVADE_ART`, `EVADE_HQ`, `EVADE_REC` (칸 / 물러날 행) | 3 / 5, 3 / 5, 2 / 4 | :56, :62, :64 |
| `ART_FRONT_NUM`, `ART_FRONT_DEN`, `ART_BEHIND_MAX`, `ART_BEHIND_DIV`, `ART_MOVE_MIN` | 6, 10, 6, 3, 2 | :58 |
| `GHOST_FIRE_AMMO`, `GHOST_FIRE_P` | 0.5, 0.12 | :59 |
| `REC_WAIT_MIN`, `REC_OBJ_FAR`, `REC_STANDOFF` | 120분, 5칸, 4칸 | :65 |
| `REC_PATROL`, `REC_SCATTER`, `REC_AHEAD` | 8칸, 7(−3), 6행 | :67-69 |
| `BREAK_R`, `BREAK_ORG` | 0.5, 45 | :77 |
| `WITHDRAW_STR`, `WITHDRAW_ORG`, `WITHDRAW_DIST`, `WITHDRAW_ROWS` | 32, 24, 2칸, 3행 | :78 |
| `AT_FOLLOW`, `AT_ARMOR_R` | 3칸, 1.1 | :79 |
| `OBJ_BONUS` | 1.15 | :81 |
| `RETAKE_ORG`, `RETAKE_DIST`, `RETURN_ORG`, `WAIT_PUSH` | 45, 7칸, 50, 3 | :88-89, :92 |
| `DUR_MIN`, `WEATHER_TURNS` | 2,160분, 13 | `battle.ts:16,47` |
| `AI_ASSIGN_MIN`, `AI_THINK_MIN` | 30분, 10분 | :76 |
| `DEF_ENT_START` | 540 진지 분 | :69 |
| `SCORE_MEN` | 800명 | :90 |
| `NEVER`, `NOT_SEEN` | −396틱, −4틱 | :55 |
| `ROUT_BONUS_DIV` | 2 | `units.ts:21` |

- 데이터에서 오는 값(`night`, `supply`, `stealth`, `mtnf`, `nmove`, `hold`)은 표에 넣지 않는다. #46이 `DataSet`에 넣었다(`types.rs:87-92`).
- #46이 옮긴 `weather.rs:40`의 `Fx::ratio(35, 100)`와 `deploy.rs:61-62`의 배치 행도 박힌 계수다. 이슈가 가리킨 범위는 상태가 있는 규칙이라 권장은 "이번에 함께 옮긴다, 값이 그대로면 `golden_hashes.txt`가 변하지 않는다"이다(Q9).

### 1.2 state_owners

| 상태 | 주인 | 쓰는 곳 | 해시 |
| --- | --- | --- | --- |
| 난수 | `State.rng` | `Battle::new`(날씨 13구간, `battle.ts:46-47`), 매복(`move.ts:60`), 후퇴·돌격(`combat.ts:35,43,52`), 효력사(`support.ts:34,38`), 정찰대(`support.ts:52,53`), 내장 AI(`ai.ts:59,69`). 전역 난수 없음 | 넣음 |
| 시야 장부 `seen`·`mem`·`ghosts`·`vis` | `State` | `vision::update`(분마다)와 `vision::spot_now`(`move.ts:60,71`, `combat.ts:72`)만 쓴다. 나머지는 읽기만 한다 | 넣음 |
| 시야선 메모 | **처음에는 없다.** 필요해지면 `Battle`의 `State` 밖 필드 `los: LosMemo` | `vision::update`만 쓴다(시야선을 부르는 곳이 `vision.ts:20,28` 둘뿐이다) | 뺌 |
| 경로 탐색의 임시 표(막힌 칸, 비용, 이전 칸, 힙, 걸음 속도 4칸) | `path_to` 호출의 지역 변수 | 호출이 끝나면 버린다. 호출을 넘는 경로 캐시는 두지 않는다(TS에도 없다, `move.ts:37-49`) | 뺌 |
| 날씨 예보 `weather` | `State`, 만든 뒤 불변 | `Battle::new` | 넣음 |
| 지금 날씨 `wx`·`hour`·`night` | `State` | `weather::set_env`(분 처리 첫머리, `battle.ts:75`)만 쓴다 | 넣음 |
| 점수 | 저장하지 않는다 | `Battle::score()`가 `obj_owner`와 `sides[].lost`에서 계산(`battle.ts:87-91`) | — |
| 진영 손실·와해 수 | `State.sides` | `units::hurt`, `units::kill`만 쓴다. 부대 `lost`와 같은 순간에 더한다(`units.ts:19,21`) | 넣음 |
| 내장 AI 목표 `ai_tgt` | `State` | `ai::assign`이 진영 것을 통째로 갈아 끼운다(`ai.ts:24`) | 넣음 |
| 내장 AI 기록·사건 기록 | `Battle.out` | `ai::note`, 규칙의 사건 자리 다섯 곳. `take_*`가 비운다 | 뺌 |
| 전장 `Map`, 데이터, 데이터 해시 | `Battle`의 불변 필드(`Env`) | `Battle::new`·`restore`에서 한 번 | 머리에 지도 ID와 데이터 해시 |

- 규칙 함수의 모양은 `fn(env: &Env, s: &mut State, out: &mut Out)`이다. 부대는 색인으로 넘긴다(다른 부대를 고치는 동안 빌림이 겹치지 않게).
- `wx`·`hour`·`night`·`t`는 저장 시점에는 `minute`과 `weather`에서 나오는 값이다(measured: 9판 전 분에서 `t = minute`, `wx = weather[min(12, minute / 180)]`, `hour = (6 + minute / 60) % 24`). 그래도 상태에 둔다: 한 분 안에서는 `t`가 틱마다 달라지고, ADR이 TS의 필드 순서를 따르라고 했다(ADR:258). 복원은 어긋난 값을 거절한다(3장).
- 코어에 `static mut`, `thread_local`, `OnceLock`, `RefCell`을 두지 않는다(#46 계획 2장과 같다).

### 1.3 boundary

#### 모듈 배치 (`crates/core/src/`)

| 파일 | 내용 | TS 대응 | 예상 줄 수 (guess) |
| --- | --- | --- | --- |
| `coef.rs` | 계수 상수 표 | `move.ts:14-27` 등(1.1) | 170 |
| `state.rs` | `State`, `Unit`, `Order`, `Mission`, `Patrol`, `Mem`, `Ghost`, `OrdMap`, 열거형 | `types.ts:42-72` | 200 |
| `decode.rs` | `Reader`, `Decode` 트레이트, 기본형 구현, `state_struct!` | 새로 만듦 | 180 |
| `save.rs` | 머리, `save`, `restore`, 복원 거절 규칙 | `battle.ts:137-147,165-166` | 150 |
| `units.rs` | `own`, `foe`, `moving`, `men`, `capture`, `hurt`, `kill`, `foes_adj` | `units.ts` | 90 |
| `weather.rs` | (#46) + `set_env` | `weather.ts:22-24` | +20 |
| `vision.rs` | `base_range`, `conceal`, `expose`, `update`, `snap`, `spot_now`, `hex_observed` | `vision.ts` | 150 |
| `path.rs` | 걸음 비용(유리수), 힙, `path_to` | `move.ts:8-49` | 200 |
| `movement.rs` | `move_units` | `move.ts:51-77` | 110 |
| `orders.rs` | `order_move`, `plan_attack`, `order_attack`, `lose_target`, `order_stop`, `fire_check`, `order_fire`, 정찰대 | `orders.ts` | 110 |
| `combat.rs` | `estimate`, `retreat`, `seize`, `assault`, `skirmish`, `tick` | `combat.ts` | 260 |
| `support.rs` | `pick_target`, `arty_tick`, `patrol_tick`, `recover_tick` | `support.ts` | 230 |
| `ai/mod.rs` | `note`, `known_enemies`, `free_near`, `assign`, `seen_as`, `go_to`, `fall_back` | `ai.ts:11-48` | 150 |
| `ai/think.rs` | `think` | `ai.ts:50-93` | 200 |
| `battle.rs` | `Setup`, `Battle`, `new`, `start`, `minute_tick`, `step`, `score`, `check`, `apply`, `aim`, `set_commander`, `set_manual` | `battle.ts` | 280 |
| `replay.rs` | `Command`, `Input`, `TimedInput`, `replay_end_hash*`, `replay_bytes` | `engineSim.ts:205-223`, `replayPlayer.ts:28-48` | 100 |
| `probe.rs` | (#46) + `battle.*` 3줄 | — | +40 |
| `lib.rs` | 모듈 선언 + WASM 내보내기 `replayHash` | — | +10 |

- `move`는 Rust 예약어라 `path.rs`와 `movement.rs`로 나눈다. 나누는 자리는 책임 경계다(비용·경로 계산 = 순수, 이동 = 상태를 고침).
- 300줄 신호에 걸릴 수 있는 것은 `battle.rs`와 `combat.rs`다. 넘으면 `battle.rs`에서 명령 접수(`check`·`apply`·`aim`)를 `intake.rs`로 뺀다.
- `canon_struct!`(쓰기만)는 데이터 구조체에 그대로 쓴다. 데이터에는 `&'static str`이 있어 읽을 수 없다(`types.rs:51`). 상태에는 쓰기와 읽기를 함께 만드는 `state_struct!`를 따로 둔다. `canon_enum!`에는 읽기(`모르는 번호 → 오류`)를 더한다.

#### 리플레이 실행 파일의 위치

새 크레이트 `crates/replay`(패키지 `rules-replay`, lib + bin). 의존성은 `rules-core`와 `serde_json`이다.

- lib: `pub fn parse(data: &DataSet, json: &str) -> Result<(Setup, Vec<TimedInput>, i32 /*duration*/, String /*endHash*/), ParseError>`.
  `setupOf`(`engineSim.ts:41-60`)와 `rosterOf`(:29-37)를 옮긴 것이다: 편성 → `build_roster`(코어) → `attacker-1`… id → 배치 대조(편성에 없는 부대, `typeId` 불일치는 거절).
- bin: `rules-replay hash <파일>`(끝 해시 한 줄. 파일의 `endHash`와 다르면 종료 코드 1), `rules-replay bytes <파일>`(정규 바이트를 표준 출력으로. engines가 WASM에 먹인다).
- 거절하는 것: `ruleVersion`·`dataVersion`이 코어와 다름(`replayPlayer.ts:18`과 같은 뜻), 모르는 지도·진영, 정수가 아닌 수, 지도 밖 칸. 시드는 정수의 하위 32비트를 `u32`로 넘긴다(ADR:228).
- 코어는 그대로다: `Cargo.toml`의 `[dependencies]`는 `sha2` 하나(`crates/core/Cargo.toml:10-11`), `serde_json`은 지금처럼 `[dev-dependencies]`(:16-17).
- `serde_json 1.x`는 이미 `Cargo.lock`에 있다(`Cargo.lock:144`, measured). 새로 내려받는 크레이트는 없다(inferred: 같은 판을 쓰면).

#### WASM 내보내기 (engines 검사용 최소)

```rust
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(js_name = replayHash)]
pub fn replay_hash_wasm(bytes: &[u8]) -> String   // 오류면 "error: …"를 돌려준다(패닉하지 않는다)
```

- 지금의 `coreHashes()`(`lib.rs:16-20`)에 하나를 더한다. 바이트가 들어가고 문자열이 나온다. 구조체를 JS와 주고받지 않는다.
- 브라우저용 빌드, `Battle`을 JS에 내놓는 일, 리플레이 객체를 코어 입력으로 바꾸는 JS 쪽 길은 #49다.

#### 건드리지 않는 것

`src/api/**`, `src/components/**`, `app/**`, `e2e/**` 변경 0건. `src/engine/**`는 테스트 파일만 더한다(대조 자료 생성, 통계 하네스). TS 엔진의 규칙 파일은 그대로다(#45: #55까지 기준이다).

### 1.4 candidates

**C1. 상태 구조: TS 그대로 vs 재구성**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| A. TS 필드를 1:1로(보초 값 `-1`, `q`·`r`·`n`, `Mem`의 선택 필드 넷 포함) | 기각 | ADR R6이 보초 값을 금지한다. 같은 사실이 두 필드에 있으면 복원이 어긋난 조합을 하나하나 거절해야 한다 |
| B. TS의 순서와 이름을 따르되 `n`·`q`·`r`을 빼고, `-1`은 `Option`, `Mem`은 `Option<Ident>` | **권장** | 검토자가 TS와 필드 대 필드로 맞춰 볼 수 있다. 표현할 수 없는 잘못된 상태가 줄어든다. ADR:258의 "순서를 따른다"와 맞는다 |
| C. 재구성(이동·사격·시야를 하위 구조체로 묶음, `seen`을 `mem`에서 유도, `wx`·`hour`·`night`·`t`를 `minute`에서 유도) | 기각 | `seen`은 `mem`과 늘 같은 키·수준이라(measured: 9판 전 분에서 불일치 0) 뺄 수 있지만, ADR 적용 표가 `seen` = 배열로 정했고(ADR:371) 조회가 O(1)이어야 한다. 묶음은 #48·#49가 읽을 때 TS와의 대응을 흐린다 |

**C2. 리플레이 실행 파일의 위치**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| A. `crates/core/examples/replay_hash.rs` + 지금의 dev-dependency `serde_json` | 차선 | 크레이트를 늘리지 않고 코어 런타임 의존성도 0이다. 다만 JSON → `Setup` 변환(거절 규칙 포함)이 예제 파일 안에 갇혀 테스트하기 어렵고, #49와 M3 서버가 다시 쓸 수 없다 |
| B. 새 크레이트 `crates/replay`(lib + bin) | **권장** | 변환이 lib라 단위 테스트를 붙일 수 있다(`replay.test.ts:124-132`의 거절 사례). 코어는 JSON을 모른다. 이슈의 "네이티브 실행 파일"이 제품 산출물로 남는다 |
| C. `crates/core/src/bin/` + 선택 의존성 `serde_json`(feature) | 기각 | 코어의 `Cargo.toml`에 런타임 의존성이 생긴다. 작업 공간의 다른 크레이트가 feature를 켜면 WASM 빌드에도 들어온다. 금지 목록 grep(`engines.sh:10`)이 bin 코드까지 덮는다 |
| D. Node 스크립트가 JSON을 정규 바이트로 바꾸고 실행 파일은 바이트만 읽음 | 기각 | 형식이 JS 인코더와 Rust 디코더 두 곳에 생긴다(#46 계획 C1-D와 같은 이유) |

**C3. 통계 대조 하네스의 구성**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| A. TS: 환경 변수로 켜는 vitest 파일(`src/engine/stats.long.test.ts`) · Rust: 코어 예제(`examples/ai_battles.rs`) · 두 쪽이 같은 열의 TSV를 내고 TS 쪽이 표를 만든다 | **권장** | 선례가 둘 있다(`parity.long.test.ts:9` `PARITY_LONG`, `perf.long.test.ts:15` `PERF_OUT`). Rust 쪽 초기 조건은 코어만으로 만든다(`ai_pick`·`build_roster`·`auto_deploy`가 #46에서 TS와 정확히 같다, ADR:394). JSON도 새 의존성도 필요 없다 |
| B. TS: 독립 Node 스크립트 | 기각 | TS 엔진은 확장자 없는 import와 JSON import를 쓴다. `node`로 바로 못 돌리고 로더 훅이 필요하다(9장에서 그렇게 쟀다, measured). #46 계획 C3과 같은 이유 |
| C. 두 엔진을 한 프로세스에서(vitest가 WASM을 불러 Rust 쪽도 실행) | 기각 | #49의 JS 경계를 미리 만들어야 한다 |
| D. Rust: `crates/replay`의 두 번째 bin | 기각 | JSON이 필요 없는 일에 `serde_json` 크레이트를 지난다. 예제는 `core_hashes`의 선례가 있다(`engines.sh:18`) |

**C4. 시야선 메모의 주인**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| A. 메모 없음(`hex::los`를 매번 계산) | **권장(처음)** | TS 한 판에 시야선 호출 100만~180만 번, 그 가운데 메모에 없던 쌍은 8천~1만 7천 개, 계산한 걸음은 1만 5천~4만 2천이다(measured). 메모가 없으면 호출마다 평균 2걸음 남짓을 다시 계산한다. 5장의 측정이 1초를 넘기고 시야가 원인일 때만 B로 간다 |
| B. `Battle`의 `State` 밖 필드 `LosMemo`(칸 쌍 → 모름·보임·막힘) | 차선(측정 뒤) | 빌림이 단순하다(`vision::update`에만 `&mut`). 판마다 비어서 시작한다. 정규 바이트와 무관하다(ADR:261) |
| C. `Map` 안에 `RefCell` 메모(TS의 `EngineMap.los`, `types.ts:38`) | 기각 | `Map`은 `canon_struct!`라 바이트가 `hex.*` 기준 해시에 든다(`hex.rs:6-23`, `probe.rs:71`). 내부 가변성이 코어에 들어온다 |
| D. `prep_map`에서 전체 쌍(87만) 미리 계산 | 기각 | 판마다 87만 쌍을 계산한다. 쓰는 쌍은 2% 미만이다(measured: 1.7만 / 87만) |

메모를 넣는다면 "메모가 있을 때와 없을 때의 끝 해시가 같다"를 테스트로 둔다(ADR:98의 캐시 규칙과 같은 뜻).

**C5. Rust 규칙 테스트의 자리**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| A. 크레이트 안 `#[cfg(test)] mod`(`src/tests/`), 상태는 `pub(crate)`로 직접 고친다 | **권장** | TS의 `edit`(`testkit/mini.ts:20`)가 상태를 직접 고친다. 공개 API에 상태를 바꾸는 문을 내지 않아도 된다 |
| B. 통합 테스트(`crates/core/tests/`) + 공개 `state_mut()` | 기각 | #48·#49가 잘못 쓸 수 있는 공개 변경자가 생긴다 |

공개 API만 쓰는 테스트(결정성, 저장·복원, 대조 자료)는 지금처럼 `crates/core/tests/`에 둔다. 공개 API가 #49에 충분하다는 증거가 된다.

**C6. engines에서 WASM에 리플레이를 넣는 법**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| A. 네이티브 실행 파일이 JSON → 정규 바이트, Node가 그 바이트를 `replayHash(bytes)`에 넘김 | **권장** | 읽기(`Decode`)는 복원 때문에 어차피 있다. 내보내기가 "바이트 → 문자열" 하나다 |
| B. 고정 리플레이를 Rust 코드(`probe.rs`)에 상수로 적음 | 기각 | 네이티브 실행 파일이 읽는 파일과 WASM이 돈 것이 같다는 보장이 없다 |
| C. WASM에 `serde_json`을 실어 JSON 문자열을 받음 | 기각 | #49가 정할 경계를 미리 정한다. 코어 WASM에 파서가 들어간다 |

### 1.5 decomposition

순차 지시서 셋을 권한다. 경계마다 다섯 검사가 통과하고, 앞 지시서의 산출물만 보고 독립 검토를 할 수 있다.

| 지시서 | 내용 | 이 경계에서 통과하는 것 | 검토의 초점 |
| --- | --- | --- | --- |
| **A. 상태·저장·시야·이동·명령** | `coef.rs`(표 전부), `state.rs`, `decode.rs`, `save.rs`, `units.rs`, `weather::set_env`, `vision.rs`, `path.rs`, `movement.rs`, `orders.rs`, `battle.rs`(분 처리는 환경 → 시야까지, 명령 접수 전부), 대조 자료(걸음 비용, 관측 거리) | 고정 바이트·왕복·거절(3장 D4~D7), 걸음 비용 대조, 규칙 테스트 7건(2장 표의 "A"), 다섯 검사 | 정규 바이트의 필드 순서와 번호, 걸음 비용 유리수, 복원 거절 규칙, 계수 표의 값 |
| **B. 교전·지원·내장 AI** | `combat.rs`, `support.rs`, `ai/`, `minute_tick` 완성, 대조 자료(전투력 비), 규칙 테스트 나머지 14건, 결정성 테스트 전부, 문턱 테스트, `probe`의 `battle.*` 3줄과 기준 해시 | 규칙 테스트 21건, 결정성 D1~D9, `npm run engines`(네이티브 = WASM, 내장 AI 전투 3줄 포함) | 난수를 부르는 순서, 순회 순서, 동점 처리, 내장 AI가 장부만 읽는지 |
| **C. 리플레이·engines·통계·성능** | `replay.rs`, WASM `replayHash`, `crates/replay`, 고정 리플레이, `engines.sh`, `examples/ai_battles.rs`, `stats.long.test.ts`, 성능 측정(넘으면 대책), 이슈에 올릴 표 | 수용 기준 3·4·5, 다섯 검사 | 리플레이 변환의 거절 규칙, 통계 표와 차이의 원인, 측정 방법 |

- **blocking_first**: A의 `state.rs` → `decode.rs`·`save.rs` → `units.rs` → `vision.rs` → `path.rs` → `movement.rs`·`orders.rs` → `battle.rs`. 그다음 B, C.
- **A와 B를 나누는 이유**: A는 난수를 매복 한 곳에서만 쓰는 정수·유리수 영역이고 TS와 함수 단위로 맞춰 볼 수 있다. 되돌리기 비싼 결정(8.1의 1~4)이 모두 A에 있어, 그 위에 1,000줄을 더 쌓기 전에 검토된다. A의 `Battle`은 교전이 없는 채로도 테스트 7건과 저장·복원 판별 기준을 채운다.
- **A 끝의 `minute_tick`**: `set_env` → `vision::update` → 종료 판정. 내장 AI·교전·포병·정찰대·회복 호출은 B에서 더한다. 상태 형식은 A에서 끝나므로 B는 형식 번호를 올리지 않는다.
- **independent_streams**: 하나 있다. TS 쪽 통계 하네스(`src/engine/stats.long.test.ts`)는 Rust에 기대지 않고 새 파일 하나만 만든다. A·B와 나란히 다른 worktree에서 갈 수 있다. 권장은 그래도 C에 묶는 것이다(TSV 열을 Rust 예제와 함께 정해야 한다).
- **shared_mutable_state**: `crates/core/src/lib.rs`(모듈 선언), `Cargo.toml`(작업 공간), `scripts/engines.sh`, `crates/core/tests/golden_hashes.txt`, `src/engine/core-fixtures.test.ts`(대조 자료). 세 지시서가 모두 닿으므로 순차로 간다.
- **한 구현자가 한 번에 못 끝내는 이유**: Rust 약 2,600줄 + 테스트 약 1,500줄(guess). TS 687줄이 한 줄에 여러 문장을 담은 조밀한 코드다(`combat.ts:38`은 한 줄에 대입 10개).

---

## 2. 테스트 이식 계획

### 2.1 testkit

`crates/core/src/tests/kit.rs`(`#[cfg(test)]`).

| TS | Rust | 비고 |
| --- | --- | --- |
| `mini(units, commanders)` (`testkit/mini.ts:11-19`) | `kit::mini(&[Put], [Commander; 2]) -> Battle` | 백마고지, 시드 1, 국군 대 북한군, id `u1`…, 날씨는 전부 맑음, 진지 0. `Put = (Side, &str /*편제 id*/, i32, i32)` |
| `edit(b, f)` (:20) | `kit::edit(&mut Battle, impl FnOnce(&mut State))` | 상태를 고치고 기록(`out`)을 비운다(TS의 `restore`가 비운다, `battle.ts:166`) |
| `put(s, n, q, r)` (:21) | `kit::put(&mut State, n, q, r)` | `idx`만 바꾼다(`q`·`r` 필드가 없다) |
| `hex`, `steps`, `KEEP` (:6, :22, :24) | 같은 이름 | |
| `portSetup(script)` (`testkit/demo.ts:158-169`) | `kit::auto_setup(map, atk, def, seed, credits, commanders) -> Setup` | `ai_pick` → `build_roster` → `auto_deploy`(공격측 크레딧 × 1.3 반올림). id `u1`… |
| `knownAt` (`demo.ts:121`) | `kit::known_at(&State, side, n) -> Option<Hex>` | |
| `attackerView` (`decisions.test.ts:180-189`) | `kit::attacker_view(&Battle) -> View` | `View`는 `PartialEq + Debug`. 상태 형에 `Clone, PartialEq, Debug`를 붙인다 |
| `ghostsOf`, `aim`, `attack`, `near` (:32, :102-104) | 직접 쓴다 | TS의 빨강 기록용 우회라 Rust에는 필요 없다 |

테스트가 쓰는 실수 값의 변환: `str = 57.3` → `Fx::ratio(573, 10)`, `ent = 1.5` → 270, `ent = 2.5` → 450, `ent = 3`(방어측 시작) → 540, 분 `t: 1` → 4틱.

### 2.2 `decisions.test.ts` 14건 → `src/tests/decisions.rs`

| # | TS (줄) | Rust 테스트 이름 | 지시서 | 기대값이 달라지는 곳 |
| --- | --- | --- | --- | --- |
| 1 | D3 (:11) | `d3_unit_losses_follow_strength_and_rout_bonus` | B | TS는 `toBeCloseTo(…, 9)`. Rust는 ① 부대 `lost`의 합 = 진영 `lost`가 **정확히 같다**(같은 `Fx` 증분을 더한다) ② `lost` 대 `men × (13 − str) / 100 + men × str / 200`은 손실 횟수만큼의 raw 오차를 허용한다(횟수 × 2 raw) |
| 2 | D1 잔상 유지 (:34) | `d1_lost_contact_becomes_a_ghost_and_stays` | A | 잔상의 `t`가 4틱 |
| 3 | D1 90분·재관측 (:53) | `d1_ghost_goes_after_90_minutes_or_when_its_hex_is_seen` | A | 없음(`364 − 4 ≤ 360`) |
| 4 | D1 정찰대 (:74) | `d1_builtin_recon_patrols_to_a_ghost` | B | 없음 |
| 5 | U1 (:86) | `u1_identification_lasts_only_while_tracked` | A | 없음 |
| 6 | D2 toward로 간다 (:106) | `d2_attack_goes_toward_not_to_the_real_position` | B | 없음(20분 여유. 도착이 1틱 일러도 같다) |
| 7 | D2 접수 (:117) | `d2_attack_is_accepted_by_own_unit_branch_and_path_only` | A | 없음 |
| 8 | D2 aim (:126) | `d2_aim_moves_toward_and_null_turns_it_into_a_move` | A | 없음 |
| 9 | D2 내장 AI 공격 (:138) | `d2_builtin_attack_follows_the_ledger_and_falls_back_to_a_move` | B | 없음 |
| 10 | D2b·U3 후퇴 (:149) | `d2b_retreat_direction_uses_known_enemies_only` | B | `retreatAt = 2` → 8틱 |
| 11 | C3 자동 사격 (:191) | `c3_auto_fire_targets_the_last_seen_hex_in_both_worlds` | B | 〃 |
| 12 | C3 접수·경로·지연 (:202) | `c3_hidden_position_and_death_do_not_change_decisions` | B | 없음(두 세계의 비교) |
| 13 | C2 (:236) | `c2_unidentified_contacts_differ_only_by_branch` | B | 없음 |
| 14 | D5 (:251) | `d5_each_side_picks_its_commander` | B | 없음 |

### 2.3 `knowledge.test.ts` 3건 → `src/tests/knowledge.rs`

| TS (줄) | Rust 테스트 이름 | 지시서 | 기대값 |
| --- | --- | --- | --- |
| O2 (:10) | `o2_ledger_entry_is_a_copy_of_the_moment_of_observation` | A | `ap`: 650명 × 57.3% = 372.45 → 372 → 400. `str = 20` → 100. 식은 ADR:372 |
| O1 자동 사격 (:38) | `o1_entrenchment_below_level_two_does_not_change_auto_fire` | B | `floor(ent)` `[0, 1]` → `ent / 180` `[0, 1]`(270분에서 6분 뒤 276분) |
| O1 인접 공격 (:58) | `o1_hidden_morale_and_low_entrenchment_do_not_change_the_attack_decision` | B | 조직력 차 > 60은 `Fx` 비교 |

### 2.4 `battle.test.ts` 4건 → `src/tests/intake.rs`

| TS (줄) | Rust 테스트 이름 | 지시서 |
| --- | --- | --- |
| 거부 사유 (:9) | `reject_reasons` | A |
| 이동 중 포병 (:23) | `moving_artillery_cannot_fire` | A |
| 거부된 명령 (:30) | `a_rejected_order_leaves_the_state_unchanged` | A |
| 내장 AI 명령 걷기 (:37) | `ai_orders_are_taken_once_and_taking_keeps_the_hash` | B |

이 넷은 `auto_setup`의 부대 번호와 좌표(`u15`, `at(12, 20)` 등)에 기댄다. 자동 배치가 TS와 정확히 같으므로(ADR:394) 값을 그대로 쓴다.

### 2.5 부동소수 차이로 기대값이 달라지는 사례

기대값은 규칙(과 ADR)에서 온다. Rust가 낸 값을 기대값으로 적지 않는다.

| 사례 | 처리 |
| --- | --- |
| 시각이 든 기대값(`t: 1`, `retreatAt: 2`) | 틱으로 쓴다(× 4). ADR:73 |
| `toBeCloseTo` (D3) | 정확히 같은 것(합)은 `assert_eq!`, 식과의 비교는 손실 횟수에 비례한 raw 허용 오차 |
| 진지 `1.5`, `2.5`, `floor(ent)` | 진지 분과 `ent / 180` |
| 시야선의 동률 차이(ADR 결정 6, 백마고지 640쌍) | 테스트의 부대 자리 31개에서 8칸 안의 5,498쌍 가운데 TS와 다른 쌍은 19개이고, **관측자–대상 쌍과 단언에 쓰인 칸에는 없다**(measured, 9장). 테스트의 전제 단언(`seen = [[2, 2]]`, 2칸 식별·3칸 미식별)을 그대로 옮겨 두면 어긋날 때 그 자리에서 드러난다. 어긋나면 기대값이 아니라 부대 자리를 옮긴다 |
| 걸음 도착이 TS보다 1틱 이를 수 있음(ADR:395) | 분 단위로 딱 맞춘 단언이 없다(#6은 20분 여유, `battle.test.ts:26`은 "이동 중"만 본다) |
| 한 분 일찍 오르는 진지 단계(ADR:396) | 테스트가 단계 경계를 지나지 않는다(가장 긴 것이 120분, 진지 0에서 시작) |

규칙 테스트에 TS와 값이 달라야 통과하는 단언은 없다(inferred: 위 표 전부).

### 2.6 함수 단위 대조 자료 (권장, 수용 기준 밖)

통계 비교는 계수 하나를 잘못 옮긴 것(0.67을 0.76으로)을 잡지 못하고, 규칙 테스트 21건은 계수를 거의 단언하지 않는다. #46의 구조(`src/engine/core-fixtures.test.ts`가 TS 엔진으로 자료를 만들고 `crates/core/tests/parity.rs`가 읽는다)를 그대로 늘린다.

| 자료 | 내용 | Rust의 판정 | 지시서 |
| --- | --- | --- | --- |
| `move.json` | 전장 3 × 편제 항목(기동·속력이 다른 것) × 날씨 6 × 밤낮 × 이웃 칸 쌍 표본 3,000건의 `hexMinutes` | 갈 수 없음이 같다. `Fx` 비용과 TS 값의 차 ≤ 2 raw. `step_ticks = ceil(4 × 정확한 값)` | A |
| `vision.json` | `baseRange`: 관측 거리 {2, 3, 6} × 밤낮 × 날씨 6 = 36건 | 정확히 같다 | A |
| `combat.json` | `estimate`의 `A`, `D`, `r`: 부대 쌍·칸·밤낮·날씨 표본 2,000건 | 상대 오차 ≤ 10⁻⁸ | B |

- TS 쪽은 `Game`을 `{ ...b.save(), map, scn, aiLog: [], log: [] }`로 조립해 내보낸 함수(`move.ts:11`, `vision.ts:8`, `combat.ts:15`)를 직접 부른다(`types.ts:88`, inferred).
- 관측 거리 36건은 손으로도 확인했다: 반올림 경계(x.5)에 오는 곱은 0.5만 든 것뿐이라(`3 × 0.5`, `6 × 0.5 × 0.5`, `2 × 0.5 × 0.5`) `Fx`에서 정확하다(inferred, `weather.json`의 값 1, 0.8, 0.5, 0.7, 0.4).

---

## 3. 결정성 테스트

`crates/core/tests/determinism.rs`(공개 API만 쓴다). 각본은 `determinism.test.ts:10-36`의 25개 입력(백마고지 240분, 이동·공격·사격·정찰대·정지, 거부되는 명령, 지휘 방식 변경, 수동 지정)을 `TimedInput`으로 옮긴 것이다. 공격의 `toward`는 TS처럼 명령 시점의 `known_at`에서 얻고 장부에 없으면 내지 않는다(:48-49).

| # | 테스트 | 원본 | 지시서 |
| --- | --- | --- | --- |
| D1 | 같은 시드·입력이면 60분마다와 끝의 해시 5개가 같다(두 번). 세 번째는 `replay_bytes` → 읽기로 왕복한 `Setup`·입력으로 | `determinism.test.ts:69-74` | B |
| D2 | 시드를 바꾸면 끝 해시가 다르다 · 시드 0 = 시드 12345 | :76-83 | B |
| D3 | 분마다 `check` 다섯 종·`save`·`score`·`ended`·`hash`를 불러도 해시가 같다. 내장 AI 기록을 걷어도 같다 | :85-92, `battle.test.ts:37` | B |
| D4 | **직렬화 왕복**: 여러 시점(0분, 내장 AI 대전의 37분·120분·끝)에서 `restore(save(b)).save() == save(b)` | 이슈 #47 기준 2, ADR:402 | A(이동까지), B(전부) |
| D5 | **고정 바이트 한 건**: 테스트 코드에 리터럴로 적은 `State`(모든 필드가 기본값이 아닌 값: 걸음 진행 중, 공격 명령, 사격 임무와 `hit` 둘, 정찰대, 식별·미식별 장부, 잔상) → 바이트가 커밋한 `tests/fixtures/state-v1.hex`와 같다 | ADR:402 | A |
| D6 | **거절**: 다른 지도 ID · 다른 규칙 판 문자열 · 다른 데이터 해시 · 다른 형식 번호 · 머리 표시 · 모르는 번호(`bool` 2, `Option` 2, 열거형 99) · 1바이트 모자람·남음 · 부대 번호·칸·편제 항목이 범위 밖 · `mem`의 중복 키 · `hit`의 키 역순 | ADR:274-276 | A |
| D7 | **중간 저장**: 걸음이 진행 중인 부대(`step_el > 0`)와 장부(`mem`·`ghosts`)가 든 시점에 저장 → 복원 → 다음 명령을 받고 60분 더 진행한 끝 해시 = 중단 없는 실행. 전제를 단언한다(진행 중인 걸음이 하나 이상, 잔상이 하나 이상) | `determinism.test.ts:94-104`, ADR:403 | A(이동·시야), B(전체 각본 120분 → 180분) |
| D8 | 끝난 전투에서 `step`은 아무것도 바꾸지 않는다 | `battle.ts:83` | B |
| D9 | 시야선 메모·걸음 속도 캐시를 넣었다면: 있을 때와 없을 때의 끝 해시가 같다 | ADR:98 | 넣는 지시서 |

**복원의 의미 검사**(D6에 더한다. ADR:274-276의 "잘못된 길이와 참조"를 구체로 적은 것, 8.3 G1):

- 길이: `obj_owner` = 목표 수, `weather` = 13, `vis[]` = 칸 수, `seen[]`·`ai_tgt[]` = 부대 수.
- 같은 사실: `t == 4 × minute`, `minute ≥ 0`, `seen[s][i]` = `mem[s]`에 `i`가 있으면 그 수준(없으면 0).
- 참조: 칸(`idx`, `next`, `path`, `post`, `Order`, `Mission.idx`, `Patrol`, `Mem.idx`, `Ghost.idx`, `ai_tgt`) < 칸 수, 부대(`tid`, `mem`·`hit`의 키) < 부대 수, `item` < 그 진영 편제 수.
- 수의 범위(`str` 0~100 등)는 검사하지 않는다. 패닉이나 범위 밖 색인을 내지 않는 값이다(inferred).

**TS의 금지 의존 테스트**(`determinism.test.ts:106-121`, `Math.random`·`Date`를 던지게 바꿈)는 Rust에서 `engines`의 grep과 clippy가 대신한다(`engines.sh:8-13`). 옮기지 않는다.

**문턱 테스트**(`src/tests/thresholds.rs`, B). 상태를 문턱의 직전·동일·직후로 고쳐 놓고 규칙의 판정을 단언한다. ADR:404의 판별 기준이다.

| 문턱 | 자리 | 직전 / 동일 / 직후 → 기대 |
| --- | --- | --- |
| 탄약 1회 | `orders.ts:25`(`ammo < 1`), `support.ts:33,44` | `1 − 1 raw` → `NoAmmo`, 자동 사격 안 함 · `1` → 쏜다 · `1 + 1 raw` → 쏜다 |
| 예비량 3회 | `support.ts:21` | 점수 1.5 미만인 표적: `3 − 1 raw` → 안 쏨 · `3` → 쏨. 점수가 정확히 1.5(식별·평지·목표 칸): 예비량 미만에도 쏨 |
| 최대량 − 0.5 | `ai.ts:59` | `최대 − 0.5 − 1 raw` → 난수를 쓰지 않는다(단락 평가) · `최대 − 0.5` → 난수를 한 번 쓴다 |
| 손실 800명 | `battle.ts:90` | 진영 손실 `800 − 1 raw` → 0점 · `800` → 1점 · `1600 − 1 raw` → 1점 |
| 보충이 문턱에 닿는 분 | `support.ts:67` | 보충 0.4, 탄약 0에서: 150분 뒤 `1` 미만, 151분 뒤 `1` 이상(ADR:78이 적은 값) |

TS와의 대조(같은 직전·동일·직후 상태를 TS 엔진에 넣은 판정)는 표의 위 넷에서 같다(inferred: 문턱 값이 이진수로 정확하다). 다른 것은 다섯째 줄이고, 원인과 건수를 9장에 쟀다.

---

## 4. 통계 대조 하네스

### 4.1 돌리는 법

| 쪽 | 파일 | 명령 | 초기 조건 |
| --- | --- | --- | --- |
| TS | `src/engine/stats.long.test.ts` (`STATS_OUT`이 있을 때만 돈다, CI 밖) | `STATS_OUT=target/stats npx vitest run src/engine/stats.long.test.ts` | `portSetup`(`testkit/demo.ts:158`): `aiPick` → `buildRoster` → `autoDeploy`, 공격측 크레딧 × 1.3 |
| Rust | `crates/core/examples/ai_battles.rs` | `cargo run -q --release -p rules-core --example ai_battles -- <전장> <공격> <방어> <크레딧> <시드 처음> <시드 끝> > target/stats/rust.tsv` | 같은 순서를 코어 함수로 |

- 두 쪽이 한 판에 한 줄씩 같은 열의 TSV를 낸다: `map atk def credits seed minutes end score_a score_d lost_a lost_d kills_a kills_d assault ambush fire retreat capture ai_orders ms`. 손실은 반올림한 정수, 사건 다섯 열은 그 판의 사건 수(두 엔진의 사건 종류가 같다, `types.ts:82-87`), `ms`는 그 판의 계산 시간이다.
- TS 테스트가 끝에 `rust.tsv`를 읽어(있으면) 표 둘을 Markdown으로 `target/stats/report.md`에 쓴다. 표 계산(평균, 표준편차, z)은 TS 쪽에서 한다. 코어에는 부동소수가 없다.
- 조건: `parity.long.test.ts:7,11`과 같은 대진과 시드를 쓴다. 다부동 국군:북한군, 백마고지 국군:중공군, 횡성 중공군:국군, 크레딧 100(공격 130), 양쪽 내장 AI, 2,160분.
  - **표 1**: 시드 12345, 2024, 77 → 9판.
  - **표 2**: 전장마다 시드 1~100 → 300판(Q3).
- 자동 배치는 시드를 읽지 않는다(`deploy.rs:2`). 시드가 바꾸는 것은 날씨와 전투의 난수다. 날씨는 TS와 Rust가 시드마다 정확히 같다(ADR:394).

### 4.2 소요 시간

| 항목 | 값 | 표시 |
| --- | --- | --- |
| TS 한 판(36시간, 이 기계, Node 24) | 2.0~2.9초 | measured(전장마다 20판 평균. #46 계획은 0.5~1.3초를 쟀다. 기계 부하에 따라 다르다) |
| TS 9판 + 300판 | 약 10~15분 | inferred |
| Rust 한 판 | 목표 1초 이내 | guess |
| Rust 309판 | 5분 이내 | guess |

### 4.3 이슈에 올릴 표

표 1. 전장 3 × 시드 3, 36시간(TS 쪽 값은 지금 엔진으로 미리 쟀다, measured).

| 전장 | 대진(공:방) | 시드 | TS 점수 | Rust 점수 | TS 손실(공/방) | Rust 손실 | TS 와해(공/방) | Rust 와해 | 첫 갈림(분, 원인) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 다부동 | 국군:북한군 | 12345 | 14:5 | | 3,000 / 4,629 | | 2 / 4 | | |
| 다부동 | 국군:북한군 | 2024 | 17:3 | | 3,130 / 5,171 | | 1 / 8 | | |
| 다부동 | 국군:북한군 | 77 | 13:7 | | 3,886 / 4,485 | | 2 / 5 | | |
| 백마고지 | 국군:중공군 | 12345 | 14:7 | | 2,973 / 6,670 | | 0 / 6 | | |
| 백마고지 | 국군:중공군 | 2024 | 14:7 | | 2,636 / 6,488 | | 0 / 7 | | |
| 백마고지 | 국군:중공군 | 77 | 14:8 | | 3,815 / 6,553 | | 1 / 6 | | |
| 횡성 | 중공군:국군 | 12345 | 6:12 | | 6,118 / 3,598 | | 5 / 2 | | |
| 횡성 | 중공군:국군 | 2024 | 6:11 | | 5,338 / 3,730 | | 3 / 3 | | |
| 횡성 | 중공군:국군 | 77 | 8:10 | | 6,815 / 2,755 | | 7 / 1 | | |

"와해(공/방)"는 그 진영이 잃은 부대 수다(TS의 `sides[상대].kills`). 아홉 판 모두 2,160분에 시간 종료다(measured).

표 2. 같은 조건 100판(시드 1~100).

| 전장·대진 | 엔진 | 공격 승 / 무 / 방어 승 | 평균 점수(공:방) | 공격측 평균 손실 ± 표준편차 | 방어측 평균 손실 ± 표준편차 | 시간 종료 / 전멸 | z(공 손실) | z(방 손실) | z(점수 차) | 판정 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

승패는 점수가 큰 쪽이다(같으면 무). 사건 수 다섯 열의 평균은 표 아래에 한 줄씩 붙인다.

### 4.4 "눈에 띄는 차이"의 기준 (제안)

- 승률만으로는 못 가른다. TS 20판 표본에서 다부동 20:0:0, 백마고지 20:0:0, 횡성 4:0:16이었다(measured). 두 전장은 승률이 늘 100%라 차이가 드러나지 않는다. 그래서 평균 손실과 평균 점수 차를 함께 본다.
- z = (TS 평균 − Rust 평균) / sqrt(s_TS² / n + s_Rust² / n).

| 판정 | 조건(전장마다) | 할 일 |
| --- | --- | --- |
| 눈에 띄는 차이 | 승률 차 ≥ 15%p, 또는 공·방 평균 손실이나 평균 점수 차의 \|z\| ≥ 3, 또는 종료 사유(시간/전멸) 판수 차 ≥ 10 | 원인을 적는다(4.5) |
| 주의 | 2 ≤ \|z\| < 3 | 시드 101~300으로 200판을 더 돌려 다시 판정한다 |
| 같음 | 그 밖 | 표만 남긴다 |

- 비교 9개(전장 3 × 지표 3)에서 \|z\| ≥ 3이 우연히 나올 확률은 합쳐 약 2%다. \|z\| ≥ 2로 잡으면 약 35%라 재판정 단계를 둔다(inferred: 정규 근사).
- 표 1(한 판씩)에는 문턱을 두지 않는다. 난수 흐름이 갈린 뒤의 한 판은 서로 다른 표본이다(#45).

### 4.5 원인 분석 방법

1. **알려진 원인 다섯 가지**(모두 TS의 부동소수에서 온다. 규칙 차이가 아니다).

| # | 원인 | 근거 |
| --- | --- | --- |
| K1 | 시야선의 동률 걸음(전장마다 약 0.08%의 칸 쌍) | ADR:323-327 |
| K2 | 걸음 도착이 TS보다 1틱 이르다(걸음의 12%) | ADR:395 |
| K3 | 진지 단계가 TS보다 1분 이르다 | ADR:396 |
| K4 | 탄약 보충이 문턱에 닿는 분이 다르다(보충 0.4·0.25에서 한 분) | 9장, measured |
| K5 | 같은 비용의 경로가 여럿일 때 고르는 경로가 다를 수 있다(TS는 실수 합의 마지막 비트로, 코어는 정확히 같은 합에서 힙 순서로 고른다) | inferred, 8.3 G4 |

2. **첫 갈림 추적**(표 1의 마지막 열). 같은 시드로 두 엔진을 돌리며 분마다 한 줄을 낸다: 난수 상태(`u32`), 부대마다 `idx`·`next`·생사·명령 종류, 진영마다 `seen` 수준, `obj_owner`. 이 값들은 정수라 갈리기 전에는 정확히 같아야 한다. Rust 예제에 `--trace`를 두고, TS 쪽은 `traceOf`(`testkit/demo.ts:89`)의 값을 쓴다. 처음 다른 분에서 무엇이 먼저 달랐는지로 K1~K5를 가린다(칸 도착 → K2·K5, `seen` → K1, 진지 → K3, 사격 시작 → K4).
   - **K1~K5 어느 것도 아닌 첫 갈림은 이식 오류다.** 이 추적이 순회 순서나 난수 호출 순서를 잘못 옮긴 것을 잡는 주된 그물이다. 규칙 테스트 21건으로는 부족하다.
3. **문턱을 넘은 지표가 있으면** 사건 수 열(돌격, 매복, 효력사, 후퇴, 점령, 내장 AI 명령 수)의 평균을 두 엔진에서 견준다. 어느 규칙에서 벌어졌는지가 좁혀진다(효력사만 다르면 K4와 시야, 돌격만 다르면 이동과 내장 AI).
4. 그래도 설명되지 않으면 host에 NEEDS_DECISION으로 올린다. 규칙이나 수치를 바꿔 맞추지 않는다.

---

## 5. 성능

**측정 방법**

- `ai_battles` 예제가 판마다 `std::time::Instant`로 `Battle::new`부터 끝까지의 시간을 `ms` 열에 적는다. 시간 측정은 예제에만 있다(`crates/core/src`에는 `std::time`이 금지다, `engines.sh:10`). 마이크로초 정수로 계산한다(clippy의 부동소수 금지가 예제에도 걸린다, `engines.sh:8`의 `--all-targets`).
- 빌드: `--release`, 작업 공간의 `overflow-checks = true` 그대로(`Cargo.toml:6`). 실제로 쓸 프로필로 잰다.
- 조건: 표 1의 9판을 다섯 번씩. 판마다 중앙값과 최댓값, 기계(CPU, 코어 수), `rustc` 판을 적는다. 판정은 "9판의 중앙값이 모두 1초 이내"다(PRD 12장 "전투 전체(36시간)를 1초 이내", `PRD/DivisionCommandPost_PRD.md:519`).
- WASM의 시간은 참고로만 잰다(Node에서 `replayHash`). 브라우저의 값은 #49가 잰다(#49 수용 기준 4).

**예상되는 뜨거운 자리**(TS 한 판의 호출 수, measured)

| 자리 | 호출 수 | 비고 |
| --- | --- | --- |
| `hexMinutes` | 34만~170만 | `i128` 통분. 경로 탐색 921~1,181번이 부른다 |
| 시야선 | 100만~180만 | 메모가 있으면 실제 계산은 8천~1만 7천 쌍 |
| 난수 | 5,500~7,800 | 무시해도 된다 |

**1초를 넘을 때의 대책** (ADR이 허용하는 것만. 끝 해시가 바뀌면 안 된다)

1. 걸음 속도 `30 / v`를 경로 탐색 한 번마다 미리 계산한다(부대·날씨·밤낮이 같은 동안 도로·지형 0~2의 네 값). 반올림 전의 분수를 보존한다(ADR:97, :129).
2. 시야선 메모(1.4 C4의 B). 순수 메모라 해시 밖이다(ADR:261).
3. 경로 탐색의 임시 표를 `Battle`의 작업 공간으로 옮겨 다시 쓴다(상태가 아니다. 결과가 같다).
4. 그래도 넘으면 멈추고 측정값과 함께 host에 올린다. `Fx` 형식, 반올림, 힙, 순회 순서는 바꾸지 않는다(ADR:129 "형식은 바꾸지 않는다").

대책마다 `battle.*` 기준 해시와 고정 리플레이의 끝 해시가 그대로여야 한다(3장 D9).

---

## 6. engines 검사 변경

`scripts/engines.sh`에 더하는 것(지금의 순서는 clippy → grep → 데이터 검사 → 테스트 → 네이티브·WASM 해시 대조, `engines.sh:8-28`).

| # | 변경 | 지시서 |
| --- | --- | --- |
| 1 | `core_hashes`에 `battle.dabu`, `battle.baek`, `battle.hoeng` 3줄: 표 1의 대진, 시드 12345, 양쪽 내장 AI, **360분**까지의 60분마다 해시와 끝 해시를 이어 붙인 것의 SHA-256. 지금의 네이티브 = WASM 대조(`engines.sh:18-27`)와 `golden_hashes.txt`(8줄 → 11줄)가 그대로 덮는다 | B |
| 2 | `cargo clippy`·`cargo test`를 `-p rules-core`에서 작업 공간 전체로(`crates/replay` 포함) | C |
| 3 | 고정 리플레이: `native=$(cargo run -q --release -p rules-replay -- hash <파일>)` · `cargo run -q --release -p rules-replay -- bytes <파일> > target/replay.bin` · `wasm=$(node -e '…replayHash(fs.readFileSync("target/replay.bin"))')` · `native`와 `wasm`이 다르면 실패. `hash`는 파일의 `endHash`와도 맞춰 본다 | C |

- `battle.*`를 360분으로 자르는 이유: `core_hashes()`는 `cargo test`의 `golden.rs`에서도 돈다(`tests/golden.rs:6`). 디버그 빌드에서 36시간 세 판은 길다(guess: 판당 수십 초). 36시간 전체의 두 빌드 대조는 3번(release)이 맡는다.

**고정 리플레이의 출처**

- TS의 `src/api/fixtures/replay-dabu-v1.json`(다부동, 시드 3, 양쪽 내장 AI, 90분, 입력 2개: 3분의 이동 명령과 수동 지정)의 **초기 조건과 입력은 그대로 쓸 수 있다**(inferred). 필요한 것이 다 있다: `seed`, `mapId`, `sides[].faction`·`loadout`·`deployment`, `commanders`, `inputs`, `duration`. 편성 → 부대 목록은 코어의 `build_roster`가 TS와 정확히 같고(ADR:394), 부대 id는 그 목록의 순번(`attacker-1`…)이라 `rosterOf`를 옮기면 같다(`engineSim.ts:36`).
- 그 파일을 **그대로 읽을 수는 없다.** `ruleVersion`이 `demo-engine-1`이고 `endHash`가 TS의 16자 해시(`3814a6d11947efa7`)다. 실행 파일은 판이 다른 기록을 거절해야 한다(`replayPlayer.ts:18`과 같은 뜻).
- 그래서 `crates/replay/fixtures/replay-dabu-core-1.json`을 새로 둔다: 위 필드는 TS 파일에서 복사하고, `ruleVersion`·`dataVersion`·`endHash`만 코어의 값으로 쓴다(Q1, Q2). `commands`(표시용)는 뺀다. TS 파일은 건드리지 않는다(`replay.test.ts:117-123`이 #49까지 쓴다).
- `endHash`는 실행 파일이 처음 낸 값을 적는다. 회귀를 잡는 고정값이지 정답의 증명이 아니다(TS 쪽 고정 기록과 같은 성격, `replay.test.ts:118`).
- 36시간 전체를 도는 두 번째 고정 리플레이(입력 없음, 백마고지, 시드 12345)를 하나 더 둘 것을 권한다. 90분짜리는 밤·날씨 구간 변화·탄약 문턱을 지나지 않는다. 여러 개로 늘리는 것은 #49의 기준이다(#49 수용 기준 2).

**CI**: 새 도구는 없다. `wasm-bindgen`의 `&[u8]` 인자는 지금 판(0.2.130)에 있다(inferred). `ci.yml`은 `npm run engines`를 부르므로 고칠 곳이 없다(guess: 캐시 키에 `crates/replay`가 들어가는지는 구현자가 확인한다).

---

## 7. 검증 계획

| 수용 기준 (#47) | 검사 | 명령 | 지시서 |
| --- | --- | --- | --- |
| 1. 규칙 테스트(`decisions` 14, `knowledge`, `battle`)를 Rust로 옮겨 통과 | 2장의 21건. 이름 대응표를 보고서에 싣는다. 더해서 대조 자료 3종(2.6) | `cargo test -p rules-core` | A(7건) + B(14건) |
| 2. 결정성: 같은 시드·명령 → 같은 해시, 저장 후 복원, 직렬화 왕복 | 3장 D1~D9와 문턱 테스트. ADR의 판별 기준(고정 바이트, 거절, 중간 저장)을 포함 | `cargo test -p rules-core` | A(D4~D7) + B(전부) |
| 3. 전장 3 × 시드 3의 점수·손실 표, 100판의 승률·평균 손실, 차이의 원인 | 4장의 표 1·표 2, 첫 갈림 열, 판정 | 4.1의 두 명령 | C |
| 4. 36시간 한 판의 네이티브 계산 시간 | 5장. 9판 × 5회의 중앙값·최댓값과 기계 | `ai_battles` 예제 | C |
| 5. `engines`가 고정 리플레이의 끝 해시를 네이티브와 WASM에서 대조 | 6장의 1~3 | `npm run engines` | B(1) + C(2, 3) |
| 공통: 정수·고정소수점만 | clippy `float_arithmetic`, grep(금지 목록) | `npm run engines` | 전부 |
| 공통: 내장 AI는 자기 진영이 포착한 것만 읽는다 | 두 세계 테스트(#12, #13, O1 둘, D2b). 검토에서 `ai/`와 `support::pick_target`이 `mem`·`ghosts`·아군만 읽는지 본다 | — | B |
| 공통: 화면 컴포넌트를 고치지 않는다 | `git diff --stat`에 `src/components`, `app`, `src/api`가 없다 | — | 전부 |
| 공통: 다섯 검사 | `.routing/repo_checks.json`의 다섯 명령 | typecheck, lint, test, engines, e2e | 지시서마다 |

반대 증명(구현자가 한 번 해 보고 출력만 보고서에 남긴다. 커밋하지 않는다):

- 계수 하나를 바꾸면(`OFF_NIGHT` 67 → 76) `move.json` 대조가 실패한다.
- `mem`의 순서를 번호순으로 바꾸면 `battle.*` 기준 해시가 바뀐다.
- 저장 바이트의 한 바이트를 바꾸면 복원이 거절하거나 해시가 달라진다.

**testing_mode 권고: `test_first`** (지시서 A, B). 이유: 기대값이 구현보다 먼저 있다(TS 테스트의 단언, ADR의 값, TS 엔진이 낸 대조 자료). 테스트 이음매가 준비돼 있다(`cargo test`, `core-fixtures.test.ts`). 옮길 테스트를 먼저 Rust로 적어 실패를 보고 모듈을 채우는 순서가 단위마다 성립한다. `preserve_behavior`는 지킬 기존 Rust 동작이 없어 맞지 않는다.
지시서 C는 **`test_with_change`**를 권한다: 리플레이 변환의 거절 사례는 먼저 적을 수 있지만, 통계 하네스와 성능 측정은 실패하는 테스트로 시작할 대상이 아니다(측정이다). 고정 리플레이의 `endHash`는 구현 뒤에야 나온다.

---

## 8. 되돌리기 비싼 결정, 열린 질문, ADR 보완

### 8.1 되돌리기 비싼 결정

바꾸면 상태 해시·저장된 상태·고정 리플레이가 무효가 되거나(형식 번호나 규칙 판을 올려야 한다) #48·#49가 다시 써야 하는 것.

| # | 결정 | 비싼 이유 |
| --- | --- | --- |
| 1 | `State`·`Unit`의 필드 순서와 형(1.1). `n`·`q`·`r` 제거, `Option`, `Mem`의 `Option<Ident>` | 정규 바이트 = 저장 형식 = 해시. #48이 끝에 필드를 더하고 #49가 고정 리플레이를 만든다 |
| 2 | 참조가 0 기반 부대 번호 `u16`, 칸 번호 `u16` | 상태의 모든 참조와 리플레이 입력에 든다 |
| 3 | 열거형 번호(`Phase`, `Commander`, `Order`, `Command`, `Input`, `Reject`, `AiReason`) | ADR:246 "새 값은 끝에만" |
| 4 | 걸음 비용을 1/100 정수 계수의 유리수로 계산하고 `step_ticks`를 반올림 전에 정한다 | 모든 이동의 도착 틱 → 해시. ADR:85-98이 정했고 구현의 세부(통분, 배수)가 여기서 굳는다 |
| 5 | `RULE_VERSION`의 값과 `dataVersion`의 뜻(Q1, Q2) | 리플레이 파일과 #49의 판 번호, M3의 `matches` 열 |
| 6 | 리플레이의 정규 바이트(`Setup` + `TimedInput` 목록 + `duration`) | engines가 쓰고, #49가 JS 경계에서 그대로 쓸 수 있다 |
| 7 | `Battle`의 공개 API(문자열 id, `Hex = u16`, `Option<Reject>`) | #48·#49가 위에 짓는다 |
| 8 | JSON은 `crates/replay`에만, 코어에 serde 없음 | #49의 경계 설계가 여기서 갈린다(#46 계획 6장 10번과 같은 줄) |
| 9 | 복원의 의미 검사 목록(3장) | 느슨하게 시작하면 나중에 조일 때 예전 저장이 거절된다 |
| 10 | 계수를 코드의 상수로 둔다(데이터가 아니다) | 계수를 바꾸면 규칙 판이 오른다. #53은 편제와 교리 값만 바꾼다(#53 제목, #45 표) |

싸게 바꿀 수 있는 것: 모듈 파일의 경계, testkit의 모양, 대조 자료의 표본 수, 통계 TSV의 열, 시야선 메모의 유무, 예제의 인자.

### 8.2 열린 질문 (권장안 포함)

| # | 질문 | 권장 | 근거 |
| --- | --- | --- | --- |
| Q1 | 코어의 규칙 판 문자열은 무엇인가. #49가 "규칙 판 번호를 올린다"고 했는데 머리에는 #47부터 들어간다 | **`core-1`**을 #47에서 정하고 #49가 가짜 서버의 `RULE_VERSION`을 그 값으로 맞춘다. #48이 상태에 장부를 더할 때 `core-2`로 올릴지는 #48이 정한다(그때까지 저장된 것이 없으므로 올리지 않아도 깨지는 것이 없다) | ADR:269, `engineSim.ts:24`, #49 본문 |
| Q2 | 리플레이의 `dataVersion`(문자열)과 머리의 데이터 판(해시 32바이트)을 어떻게 잇는가 | **`dataVersion` = 데이터 해시의 16진 64자**(지금 `50eb1132…`, `golden_hashes.txt:3`). 데이터 판의 뜻이 하나가 되고 스스로 검증된다. #53이 값을 바꾸면 저절로 달라진다 | ADR:270, `src/api/types.ts:244` |
| Q3 | "같은 조건 100판"의 조건은 몇 가지인가 | **전장 3개 각각 100판(시드 1~100), 합 300판.** 한 전장만 하면 승률이 100%인 전장에서 아무것도 못 본다 | 4.4, measured |
| Q4 | "눈에 띄는 차이"의 문턱 | **4.4의 표**(승률 15%p, \|z\| ≥ 3, 종료 사유 10판). host가 이슈에 이 기준을 먼저 적어 두면 사후 해석이 아니게 된다 | 이슈 #47 기준 3 |
| Q5 | 이슈에 표를 올리는 것은 누가 하는가 | **구현자는 `report.md`와 보고서에 표를 싣고, 이슈 댓글은 host가 사용자 허가 범위에서 올린다** | 저장소 규칙 AUTH-4 |
| Q6 | 탄약을 `Fx`로 두면 보충이 문턱에 닿는 분이 규칙의 정확한 값보다 한 분 늦다(8.3 G2). ADR을 고칠 것인가 | **ADR대로 `Fx`로 간다.** 차이를 표에 원인 K4로 적는다. 정수 표현은 보충 값이 1/100 단위여야 한다는 제약을 데이터에 건다. 사용자가 ADR을 확정할 때 다시 볼 수 있게 8.3에 남긴다 | ADR:78, 9장 |
| Q7 | 고정 리플레이를 TS 파일에서 복사해 새로 둘 것인가, TS 파일을 그대로 읽을 것인가 | **새 파일**(6장). 실행 파일이 판을 검사하지 않고 넘기는 길을 만들지 않는다 | `replayPlayer.ts:18` |
| Q8 | 함수 단위 대조 자료(2.6)는 수용 기준에 없다. 넣을 것인가 | **넣는다.** #45가 말한 대조의 둘째("정수 영역 함수의 정확한 일치")를 #47의 함수에도 적용하는 것이고, 계수 표를 지키는 유일한 자동 검사다 | #45 "이렇게 나눈 이유" 셋째 |
| Q9 | #46이 옮긴 `weather.rs`·`deploy.rs`의 박힌 계수도 `coef.rs`로 옮길 것인가 | **옮긴다**(지시서 A, 값 그대로). 기준 해시가 변하지 않는 것이 증거다. 범위를 좁히려면 빼도 된다 | 이슈 #47 "상수 표 하나로" |
| Q10 | 성능이 1초를 넘고 5장의 대책 1~3으로도 안 되면 | **멈추고 측정값을 올린다.** PRD 12장의 목표는 "제안이며 M2에서 측정해 다시 정한다" | `PRD/DivisionCommandPost_PRD.md:511` |
| Q11 | 통계 하네스의 TS 쪽을 A·B와 나란히 돌릴 것인가 | **C에 묶는다.** 나란히 가면 TSV 열을 두 번 맞춰야 한다 | 1.5 |

### 8.3 ADR이 부족한 곳

틀린 곳은 찾지 못했다. 보완할 곳 넷이다. 모두 ADR의 결정을 뒤집지 않는다.

| # | 자리 | 내용 | 권장 |
| --- | --- | --- | --- |
| G1 | 복원(ADR:274-276) | "잘못된 길이와 참조"가 무엇인지 목록이 없다. 상태에는 같은 사실을 두 번 적는 자리가 있다: `t`와 `minute`, `seen`과 `mem`(measured: 늘 같다), 길이가 정해진 `Vec` 다섯 | 3장의 의미 검사 목록을 ADR의 "복원"에 한 문단으로 더한다(#47의 PR에서) |
| G2 | 탄약(ADR:78) | ADR은 사례 하나(0에서 보충 0.4: TS 150분, `Fx` 151분)와 "TS와 비교가 갈릴 수 있다"를 적었다. 재 보니 규칙의 정확한 값에서 벗어나는 쪽이 `Fx`이고 그 사례만이 아니다: 보충 0.4·0.25의 모든 정확한 경계(+0.5, +1, +3회)에서 `Fx`가 한 분 늦고, 0.18에서는 같다. TS는 시작 값에 따라 정확하기도 늦기도 하다(measured, 9장). 진지(ADR:77)처럼 정수 단위로 두면 정확하다 | ADR은 그대로 두고 이 사실을 "결과"에 한 줄 더한다(Q6) |
| G3 | 걸음(ADR:79, :96) | `step_min`은 옮긴 뒤 어떤 규칙도 읽지 않는다. 도착은 `step_ticks`가, 경로 비용은 `path_to`가 정한다(`move.ts:68`의 `prog += d / stepMin`이 유일한 사용처였다). 화면의 도착 예상도 틱에서 나온다 | ADR대로 상태에 둔다(8바이트). 뜻을 "기록용"으로 적어 둔다. 빼려면 형식이 바뀌므로 지금 정한다 |
| G4 | 결과(ADR:394-397) | TS와 다른 것의 목록에 "같은 비용 경로의 선택"이 없다. TS는 실수 합이 더하는 순서에 따라 마지막 비트가 달라 동률이 깨지고, 코어는 정수 합이라 정확히 동률이 되어 힙 순서가 고른다(inferred. 건수는 재지 않았다) | 4.5의 K5로 다루고, 첫 갈림 추적에서 실제로 나오면 건수를 ADR에 적는다 |

적용 표(ADR:345-390)에 줄이 없어 구현자가 R1~R9로 정해야 하는 자리(틀린 것은 아니다):

- `combat.ts:22`의 `[1, 1.3, 1.6, 0.8][td]`: 지형 4(바다)는 색인 밖이다. TS는 `NaN`이 된다. 부대가 바다에 설 수 없으므로(`deploy.rs:69`) 코어는 패닉이 맞다(ADR:48 "버그는 두 빌드에서 똑같이 패닉").
- `combat.ts:35`의 `(행 차) * 0.5`: `Fx::from_int(d).div_int(2)`(정확).
- `support.ts:38`의 `fp * 0.9 * 0.75 / 5 * …`: 왼쪽부터, `/ 5`는 그 자리에서 `div_int(5)`(R4, R5).
- `ai.ts:33,58,79`의 "정렬 뒤 첫 원소": 안정 정렬이나 "처음 나온 최솟값·최댓값" 훑기나 결과가 같다. **`Iterator::max_by_key`는 마지막 최댓값을 돌려주므로 쓰지 않는다.** #46의 `deploy::best_by`(처음 나온 것이 이긴다, `deploy.rs:82-91`)를 `pub(crate)`로 열어 다시 쓴다.
- `combat.ts:48`의 `Math.min(3, 1 / r)`: `r`이 0에 가까우면 `ONE / r`이 범위를 넘어 패닉한다. 나누기 전에 `r ≤ 1/3`을 먼저 본다(R7이 이미 적었다. 0만 막으면 부족하다).

---

## 9. 측정 기록

전부 `/tmp/wf47-plan/`에서 돌렸다. TS 엔진은 로더 훅(`hooks.mjs`)으로 이 worktree를 **읽기만** 하며 실행했다. 계측은 메모리에서 소스 문자열을 바꿔 넣었다. 저장소 파일은 그대로다.

| 스크립트 | 잰 것 | 결과 |
| --- | --- | --- |
| `run.mjs` | 내장 AI 대 내장 AI 36시간, `parity.long.test.ts`의 대진 3 × 시드 3(12345, 2024, 77), 크레딧 100 | 4.3의 표 1(TS 쪽). 아홉 판 모두 2,160분 시간 종료. 부대 35 / 40 / 39 |
| `run.mjs` | 한 판의 호출 수 | 시야선 103만~179만 번, 그 가운데 메모에 없던 쌍 7,865~17,111, 계산한 걸음 15,399~42,250 · 난수 5,526~7,760 · 경로 탐색 921~1,181 · `hexMinutes` 34만~170만 |
| `run.mjs` | 상태의 겹치는 필드(전 분, 9판) | `seen`과 `mem`의 키·수준 불일치 0 · `t ≠ minute` 0 · `wx`·`hour`가 `minute`에서 계산한 값과 다른 것 0 · `q`·`r`이 `idx`와 다른 것 0 |
| `time.mjs` | TS 한 판의 시간(계측 없이, 전장마다 시드 1~20) | 다부동 2.9초, 백마고지 2.6초, 횡성 2.0초 |
| `time.mjs` | 20판의 승패와 평균 손실 | 다부동 공격 20승(손실 3,494 / 4,828) · 백마고지 공격 20승(3,407 / 6,336) · 횡성 공격 4승 16패(6,114 / 3,700). 모두 시간 종료 |
| `ammo.mjs` | 정수 탄약에서 분마다 `supply / 60`을 더해 +0.5, +1, +3에 닿는 분: 정확한 값 / TS(배정밀도 누적) / `Fx`(`div_int(60)` 누적) | 보충 0.4: 75 / 75~76 / 76 · 150 / 150~151 / 151 · 450 / 450~451 / 451. 보충 0.25: 120 / 120~121 / 121 · 240 / 240~241 / 241 · 720 / 720~721 / 721. 보충 0.18: 167 / 167 / 167 · 334 / 334 / 334 · 1000 / 1000 / 1000. TS의 범위는 시작 값(0, 2, 6, 9)에 따라 갈린다. TS와 `Fx`가 다른 조합은 36개 가운데 11개(보충 0.4에서 7, 0.25에서 4) |
| `los.mjs` | 백마고지에서 규칙 테스트의 부대 자리 31개 × 거리 2~8의 칸 5,498쌍: TS 시야선 대 ADR 결정 6의 정수 계산 | 다른 쌍 19개. 관측자–대상 쌍과 단언에 쓰인 칸((24,13)–(24,11), (24,8)–(24,6) 등)은 없다. 전장 전체로는 640쌍(ADR:323과 같다) |
| 셸 | 도구와 의존성 | `cargo 1.100.1`, Node 24.21 · 이 worktree에 `node_modules` 없음(vitest를 못 돌린다) · `Cargo.lock`에 `serde_json` 있음 |

확인하지 못한 것(구현자가 확인한다):

- Rust 쪽 전부. 줄 수, 한 판의 시간, 디버그 빌드에서 `battle.*` 3줄이 견딜 만한지.
- TS의 고정 리플레이를 코어 입력으로 바꿨을 때 90분이 끝까지 도는지(구조만 읽었다).
- 같은 비용 경로의 선택이 TS와 실제로 몇 번 다른지(G4).
- 규칙 테스트의 전제 단언이 코어의 시야선으로도 성립하는지. 부대 쌍에는 차이가 없지만 `vis` 칸 19개는 다르다. `attacker_view`의 `vis`는 Rust끼리만 견주므로 영향이 없을 것이다(inferred).
- `wasm-bindgen 0.2.130`이 `&[u8]` 인자를 Node 타깃에서 `Uint8Array`·`Buffer`로 받는지.
- CI의 cargo 캐시가 새 크레이트에서도 맞는지.
