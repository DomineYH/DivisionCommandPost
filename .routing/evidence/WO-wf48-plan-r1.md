# WO-wf48-plan-r1 계획 보고: 진영 시야 걸러내기를 코어로 옮기기(#48)

- task_id: wf-48 · role: planner · 기준 커밋: `0a3dea3` (#47 단계 A·B) · 작성일: 2026-12-17
- 웹 브라우저 역사·군사 교육 게임 「사단 지휘소」의 소프트웨어 설계 문서다. 부대·접촉·포착 같은 말은 게임 규칙 용어다.
- 근거 표시: `파일:줄`·이슈 번호는 읽어서 확인한 것, **measured**는 9장의 일회성 측정, **inferred**는 읽은 것에서 끌어낸 것, **guess**는 확인하지 않은 추정이다.
- 이름(`sight`, `SideView` 등)은 제안이다. 구조와 순서가 결정이고 이름은 host가 바꿔도 된다.

## 0. 요약

1. 진영 장부는 `State`의 **마지막 필드** `sight: [Sight; 2]`로 넣는다. 내용은 접촉 표(부대 → 접촉 번호와 관측 사본), 발급한 번호의 수, 표시 잔상, 본 손실 넷이다. `fog.ts`의 `asOf`·`enemyLoss`·`refreshedAt`·`events`는 상태에 넣지 않는다(1.1).
2. 장부는 **`Battle::new`의 끝과 `step`의 끝에서만** 고친다. 조회(`view`)는 `&self`다. 이것이 TS의 지연 0 규칙이자 리플레이 재생 규칙이다(`battle.ts:95`, `replayPlayer.ts:28-30`). 같은 분의 바깥 입력(`feed`·`aim`)은 `step`이 끝난 뒤에 들어오므로 "갱신 뒤 입력"이 구조로 지켜진다(1.2).
3. 지연 1·3초(L>0)의 실전에서는 접촉 번호와 잔상이 TS와 달라진다(1.2의 목록 D1~D3). 장부가 해시에 들어가므로 갱신 시점은 (설정, 입력)만의 함수여야 하고, 현실 시각의 갱신 경계는 #49의 서버가 코어 출력을 굳혀서 구현한다. **열린 질문 Q1**(권장: 받아들인다).
4. `aim`은 지금처럼 바깥 입력으로 둔다(#47의 `Input::Aim`, `replay.rs:19`). 코어는 접촉 번호를 푸는 `resolve`만 준다. **Q2**.
5. 이미 있는 `mem`·`seen`과 겹치는 것은 접촉의 값(칸·식별 사본)이다. 분 끝에서 접촉 표 = 살아 있는 부대의 `mem` 항목이다(**measured**: 36시간 3판, 어긋남 0). 번호와 직전 분의 칸은 `mem`에 없어 따로 둔다. 엔진 잔상(`s.ghosts`, 내장 AI가 읽는다)과 표시 잔상은 드물게 다르므로(**measured**: 12,960 진영·분 가운데 119) 합치지 않는다(1.2).
6. 출력은 Rust 형(`SideView`)과 그 정규 바이트(`Canon`)까지다. JSON·JS 객체는 #49다. `core_hashes`에 `view.*` 3줄을 더해 네이티브 = WASM을 대조한다(1.3).
7. 형식 번호 2, 규칙 판 `core-2`. 닿는 곳은 2장의 표다. `state-v1.hex`는 이름을 `state-v2.hex`로 바꾸고 **끝에만** 덧붙인다. 진짜 형식 1 저장 한 건을 고정해 거절을 본다.
8. 지시서는 둘을 권한다: A(장부와 형식 2) → B(출력과 누설 검사). B는 상태 바이트와 `battle.*`를 바꾸지 않는다(1.5). testing_mode는 둘 다 `test_first`.

## 1. design_note

### 1.1 data_shape

#### 진영 장부 (`crates/core/src/state.rs`, 선언 순서 = 정규 바이트 순서)

```rust
/// A contact number. Issued per side, from 1. `c{n}` at the JavaScript boundary.
pub type ContactNo = u32;

state_struct! {
    /// A contact as its side is shown it: the ledger entry (`Mem`) of the last minute, under a number of its own.
    pub struct Contact {
        pub unit: UnitIx,          // 코어 밖으로 나가지 않는다
        pub no: ContactNo,
        pub idx: Hex,
        pub ident: Option<Ident>,  // None = 미식별: 칸 말고 아무것도 없다
    }

    /// What a side has been shown of the enemy. Written at the end of `new` and of every `step`, read by `view`.
    pub struct Sight {
        /// By hex, contacts of one hex in the order of `mem`.
        pub contacts: Vec<Contact>,
        /// Numbers given out so far.
        pub issued: u32,
        /// Lost contacts: the hex and the tick of the minute in which they were last shown.
        pub ghosts: Vec<Ghost>,
        /// Men that observed enemy units lost.
        pub seen_loss: Fx,
    }
}

// State의 마지막 필드로 (state.rs:157의 ai_tgt 뒤)
pub sight: [Sight; 2],
```

- `Ghost`는 지금 있는 `state::Ghost { idx, t }`(`state.rs:76-79`)를 그대로 쓴다. `t`는 틱이다(ADR 단위 표 `Ghost.t`, ADR:73). 값은 늘 4의 배수다(분 경계).
- 정규 바이트(진영마다, 공격 → 방어): `contacts`(u32 개수 + 항목마다 `unit` u16, `no` u32, `idx` u16, `ident` 1바이트 표시 + 있으면 `br` u8·`ap` i32·`en` u8·`mv` u8) → `issued` u32 → `ghosts`(u32 개수 + `idx` u16·`t` i32) → `seen_loss` i64. 미식별 접촉은 9바이트, 식별 접촉은 16바이트다(ADR 결정 4의 표에서 계산, **inferred**).
- `issued`가 `u32`를 넘을 수 없다: 한 분에 새 번호는 많아야 부대 수(≤ 65,535, `battle.rs:150`), 분은 2,160. 36시간 3판에서 진영당 109~339였다(**measured**).
- `State` 끝에 더하므로 앞쪽 바이트는 형식 1과 같다(머리의 형식 번호·규칙 판만 다르다).

#### `fog.ts`의 필드 ↔ Rust

| TS (`fog.ts:26-35`) | Rust | 비고 |
| --- | --- | --- |
| `ledger: Map<UnitId, EnemyContact>` | `Sight.contacts: Vec<Contact>` | TS의 `Map` 순서는 좌표순으로 넣은 순서다(`fog.ts:49-58`). `Vec`의 순서가 그것이다 |
| `EnemyContact.contactId` (`"c12"`) | `Contact.no: u32` (12) | 글자 `c`는 경계(#49)에서 붙인다 |
| `EnemyContact.hex` | `Contact.idx: Hex` (`r × cols + q`) | |
| `level`, `branch`, `strengthApprox`, `entrenched`, `moving` | `Contact.ident: Option<Ident>` (`br`, `ap`, `en`, `mv`) | `Mem.ident`의 사본(`state.rs:61-73`) |
| `issued` | `Sight.issued` | |
| `ghosts: Ghost[]` (`hex`, `lastSeenAt` 분) | `Sight.ghosts: Vec<Ghost>` (`idx`, `t` 틱 = 4 × 분) | |
| `seenLoss` | `Sight.seen_loss: Fx` | 손실은 `Fx`(명), ADR:80 |
| `enemyLoss` | 없음 | 분마다 갱신하면 늘 `seenLoss`와 같다(`fog.ts:63`) |
| `asOf` | 없음 | 늘 `State.minute`다 |
| `refreshedAt` | 없음 | 현실 시각. 서버(#49) |
| `events` | 없음(상태 밖) | 진영별 사건은 `Out`에 쌓고 꺼내 간다. `seq`·`cursor`·`command_failed`는 서버(#49). ADR:262가 사건 기록을 해시에서 뺀다 |

`SideState.attackContacts`(`model.ts:57`)와 `Match.fogAt`(`model.ts:85`)은 `fog.ts` 밖의 서버 상태다. 코어에 넣지 않는다(1.2).

#### 접촉 번호의 발급 규칙 (TS 그대로, `fog.ts:45-66`)

분 끝(또는 `new`의 끝)에서 진영마다:

1. `mem[side]`를 **들어 있는 순서로** 훑어 살아 있는 부대의 항목만 고른다(`engineSim.ts:297-305`: 그 분에 와해한 부대는 접촉에서 뺀다).
2. 칸 번호 오름차순으로 **안정 정렬**한다. `byPlace`(`fog.ts:41`, 행 → 열)는 칸 번호 순과 같다(`idx = r × cols + q`, `q < cols`). 같은 칸의 순서는 `mem`의 순서다(ADR:433).
3. 정렬한 순서대로: 직전 접촉 표에 그 부대가 있으면 그 번호, 없으면 `issued += 1`의 새 값. 끊겼다 다시 잡힌 부대는 새 번호다(`types.ts:11`).
4. 직전 접촉 표에 있고 새 표에 없는 항목마다 잔상 `Ghost { idx: 직전 표의 칸, t: s.t − 4 }`를 직전 표의 순서대로 더한다(`fog.ts:60`의 `fog.asOf` = 직전 분).
5. 잔상 가운데 `s.t − t > 90 × 4`이거나 그 칸이 지금 보이는(`vis`) 것을 지운다(`fog.ts:61`, `GHOST_MIN`은 `coef.rs:87`).

같은 칸의 접촉 쌍은 흔하다: 36시간 3판에서 2,094~3,958번(**measured**). 동점 순서는 실제로 쓰이는 규칙이다.

#### 본 손실 (`fog.ts:98-104`)

`step`을 시작할 때 부대별 `lost`를 임시 배열에 담고(상태 아님), 끝에서 진영마다 상대 부대 `e`에 대해 `lost`가 늘었고 `seen[side][e] > 0`이면 늘어난 만큼을 `seen_loss`에 더한다. `seen`은 분 끝의 값이고 그 분에 와해한 부대를 포함한다(`engineSim.ts:306`, `vision.rs:38-71`: 와해한 부대의 `seen`은 다음 `update`까지 남는다). 접촉 표를 고치기 **전에** 한다(순서는 결과에 닿지 않지만 TS의 순서다, `battle.ts:92-95`).

#### 출력 형 (`crates/core/src/view.rs`, 상태 아님)

모두 `state_struct!`·`state_enum!`·`canon_enum!`으로 선언한다(`Canon`이 따라온다. `Clone, PartialEq, Eq, Debug`도).

```rust
pub struct SideView {
    pub minute: i32,              // gameTime, enemy.asOf
    pub wx: WxKind,               // weather.kind
    pub temp: i32,                // weather.tempC
    pub night: bool,
    pub units: Vec<OwnUnit>,      // myUnits: 내 부대 전부(와해 포함), 번호 순
    pub visible: Vec<Hex>,        // visibleHexes: 오름차순
    pub contacts: Vec<ShownContact>,
    pub ghosts: Vec<ShownGhost>,  // 칸 번호 순 안정 정렬(fog.ts:181)
    pub score: [Score; 2],        // [mine, enemy]
    pub objectives: Vec<Side>,    // 목표 순서대로 주인. id "obj{i+1}"은 경계에서
}
pub struct ShownContact { pub no: ContactNo, pub idx: Hex, pub ident: Option<Ident> }
pub struct ShownGhost { pub idx: Hex, pub minute: i32 }      // lastSeenAt = t / 4
pub struct Score { pub objectives: i32, pub enemy_losses: i32 }
pub struct OwnUnit { /* 아래 표 */ }
pub enum OwnOrder { Hold = 0, Move { to: Hex } = 1, Attack { target: ContactNo } = 2, Fire { at: Hex } = 3 }
pub enum Status { Ok = 0, Retreating = 1, Destroyed = 2 }
pub struct PatrolOut { pub to: Hex, pub returns_at: i32 }

pub enum SideEvent {                       // BattleEvent에서 seq와 command_failed를 뺀 것. types.ts:99-105
    Engagement { at: i32, idx: Hex, unit: UnitIx } = 0,          // unit은 내 부대
    Shelling { at: i32, idx: Hex, mine: bool } = 1,
    RetreatMine { at: i32, idx: Hex, unit: UnitIx } = 2,
    RetreatEnemy { at: i32, idx: Hex } = 3,                       // 부대 자리가 형에 없다
    Objective { at: i32, obj: u8, owner: Side } = 4,
}
pub struct AiNote { pub minute: i32, pub unit: UnitIx, pub reason: AiReason, pub act: AiKind, pub hex: Option<Hex> }
pub struct SideOut { pub events: Vec<SideEvent>, pub ai: Vec<AiNote> }
pub struct Tally { pub objectives: i32, pub enemy_losses: i32, pub strength_lost: i32, pub units_destroyed: i32 }
```

`types.ts`에 `UnitState`라는 형은 없다(지시서의 표기). 내 부대의 형은 `OwnUnit`(`types.ts:70-90`)이다.

**`OwnUnit` 필드와 수 형식** (TS는 `engineSim.ts:261-296`이 만들고 `fog.ts:110-143`이 고른다)

| TS | Rust | 식 |
| --- | --- | --- |
| `id`, `name`, `group` | `id`, `name`, `grp: String` | 사본 |
| `typeId` (`"rok-reg"`) | `item: u8` | 그 진영 편제 목록의 번호. 글자는 경계에서 만든다 |
| `branch` | `kind: UnitKind` | |
| `hex` | `hex: Option<Hex>` | 놓이지 못한 부대는 `None`. TS는 `{0,0}`을 준다(`engineSim.ts:279`) — Q7 |
| `strength` | `men: i32` | `units::men(item, str)`(`units.rs:50-52`). `Math.round(men × str / 100)`과 같은 정수 반올림(ADR 적용 표 `units.ts:12`) |
| `strengthMax` | `men_max: i32` | `item.men` |
| `morale` | `morale: i32` | `org.round()` (`Math.round`, ADR:39) |
| `ammo` | `ammo10: Option<i32>` | `item.ammo > 0`이면 `ammo.mul_int(10).round()`. **1/10회 단위의 정수**, JS가 10으로 나눈다(ADR R8). `Math.round(ammo × 10) / 10` |
| `ammoMax` | `ammo_max: Option<i32>` | `item.ammo > 0`이면 `item.ammo` |
| `entrench` | `entrench: u8` | `(ent / 180).min(3)` (ADR:77) |
| `status` | `status: Status` | `!alive` → `Destroyed`, `s.t − retreat_at <= 40`틱 → `Retreating`(`engineSim.ts:286`의 10분), 아니면 `Ok` |
| `order` | `order: OwnOrder` | `Order::Move` → `Move` · `Order::Attack { tid }` → `sight`에 `tid`가 있으면 `Attack { 그 번호 }`, 없으면 `Hold` · 그 밖에 `mission`이 있고 `fpf`가 아니면 `Fire` · 아니면 `Hold` (`engineSim.ts:262-270`, `fog.ts:111-121`, `replayPlayer.ts:52-60`) |
| `path` | `path: Vec<Hex>` | `next`가 있으면 맨 앞에(`engineSim.ts:271`) |
| `nextHexAt` | `next_hex_at: Option<i32>` | `next`가 있으면 `minute + (step_ticks − step_el + 3) / 4`. TS의 `prog`·`stepMin`은 코어에 없다(ADR:79). **TS와 값이 다를 수 있다**(3.5) |
| `manual` | `manual: bool` | |
| `emplaced` | `emplaced: Option<bool>` | `item.rng > 0`일 때만 |
| `patrol` | `patrol: Option<PatrolOut>` | `returns_at = (eta + 3).div_euclid(4)` (`Math.ceil(eta)`, `eta`는 틱) |

**점수와 결과의 수 형식**

| TS | Rust |
| --- | --- |
| `objectivePoints` (`fog.ts:160-161`) | 그 진영이 가진 목표의 `vp` 합. `points`는 `vp`다(`data.ts:94`) |
| `Math.floor(fog.enemyLoss / 800)` (`fog.ts:188`) | `sight.seen_loss.raw() / (SCORE_MEN × 2^32)` (ADR 적용 표 `battle.ts:90`과 같은 꼴, `battle.rs:242`) |
| `Math.floor(t.lost[side] / 800)` (`fog.ts:165,189`) | `sides[side].lost.raw() / (SCORE_MEN × 2^32)` |
| `Math.round(t.lost[s])` (`fog.ts:205`) | `lost.round()` |
| `unitsDestroyed` (`fog.ts:206`) | 그 진영에서 `!alive`인 부대 수(놓이지 못한 부대 포함, TS와 같다: `engineSim.ts:286`) |

좌표는 어디서나 칸 번호 `u16`이다(`{q, r}`은 경계에서). 시각은 분 `i32`다(상태 안의 틱은 출력에서 분으로 바꾼다).

#### 공개 API

```rust
impl Battle {
    /// What `side` may see now. Reads only.
    pub fn view(&self, side: Side) -> SideView;
    /// The unit and ledger hex behind a contact number of `side`. For the server's own use, never for a response.
    pub fn resolve(&self, side: Side, no: ContactNo) -> Option<(UnitIx, Hex)>;      // fog.ts:69-72
    /// The events `side` saw and the orders its built-in AI gave since they were last taken.
    pub fn take_side(&mut self, side: Side) -> SideOut;
    /// The public figures of a battle that has ended, attacker then defender.
    pub fn tally(&self) -> [Tally; 2];                                              // fog.ts:163-166, 204-207
}
/// Deployment: the units of one side, as full strength units. It is given nothing of the other side.
pub fn deploy_view(nation: &Nation, own: &[UnitSetup]) -> Vec<OwnUnit>;             // fog.ts:145-149, rooms.ts:246-253
```

- 배치 단계에는 `Battle`이 없다(전투는 양측 배치가 끝난 `Setup`으로 만든다, `battle.rs:147`). 그래서 배치 출력은 **자기 진영의 `UnitSetup`만 인자로 받는** 함수다. 상대 자료가 인자에 없으므로 내보낼 수 없다. 값은 TS의 `rosterUnit`과 같다: 병력 = 정원, 사기 100, 탄약 = 상한, 진지 0, `Ok`, `Hold`, `hex = idx`(놓기 전에는 `None`).
- `take_side`의 내용은 **`step` 끝에서** 만들어 `Out`에 쌓는다. 꺼내는 시점에 따라 달라지지 않는다. 사건 고르기는 `fog.ts:78-94`, AI 기록의 칸은 `engineSim.ts:125-129`(정지는 없음, 공격은 그 부대의 명령이 아직 공격이면 `toward`·아니면 없음, 그 밖은 목적 칸)이다. 지금의 `take_events`·`take_ai_orders`(`battle.rs:246-252`)는 그대로 둔다(양측 공개 자료). 꺼내 가지 않으면 지금의 `out.events`처럼 쌓인다.
- `view`가 `Order::Attack`의 대상을 번호로 바꾸는 규칙은 리플레이 재생의 것이다(`replayPlayer.ts:52-60`). 실전 TS와 다른 점은 1.2의 D4다.

### 1.2 state_owners

#### TS에서 장부가 바뀌는 때 (읽은 사실)

| 때 | 하는 일 | 근거 |
| --- | --- | --- |
| 전투 시작 | 양 진영 `refresh` + 공격 중 부대의 `aim` | `battle.ts:52`, `replayPlayer.ts:49` |
| 게임 1분 진행 직후 | `recordEvents`, `recordLosses` | `battle.ts:87-94`, `replayPlayer.ts:43-45` |
| 갱신 경계 | `refresh` + `aim`. L = 0이면 **분마다 진행 직후**, L > 0이면 **현실 2L초마다** | `battle.ts:82,95,102`, `types.ts:190-191` |
| 지연 설정 변경 | 진행 중인 전투 전부 `refresh` | `server.ts:64` |
| 리플레이 재생 | 분마다 `recordLosses` → `refresh` → 그 분의 입력 | `replayPlayer.ts:28-47` |

`sync` 자체는 장부를 고치지 않는다(`battleView`는 읽기만 한다, `fog.ts:173-193`). 고치는 것은 `sync`가 부르는 따라잡기(`catchUp`)이고 그 시점은 현실 시각에서 계산한다. 즉 TS에서도 "조회 횟수"는 결과에 닿지 않지만 **L > 0의 갱신 경계는 현실 시각의 함수**다. 이것은 결정적 코어에 들어올 수 없다.

#### 코어에서: 누가, 언제

| 사실 | 주인 | 고치는 곳 |
| --- | --- | --- |
| `Sight.contacts`, `issued`, `ghosts` | `sight::refresh` | `Battle::new`의 끝(`vision::update`와 `ai::assign` 뒤, `battle.rs:188-193`), `Battle::step`의 끝(`minute_tick` 뒤, `battle.rs:211`) |
| `Sight.seen_loss` | `sight::count_losses` | `Battle::step`의 끝, `refresh` 앞 |
| 진영별 사건·AI 기록(`Out`) | `view::after_step` | `Battle::step`의 끝. 상태·해시 밖 |
| `mem`·`seen`·`ghosts`·`vis`(#47) | `vision.rs` | 그대로. `sight`는 이것들을 읽기만 한다 |
| 갱신 나이(`ageMs`·`refreshMs`), 사건 번호(`seq`·`cursor`), `command_failed`, `attackContacts`, `aim`을 내는 시점, L > 0의 굳힌 화면 | 서버(#49, M3) | 코어 밖 |

한 분의 순서: 틱 4번(이동) → `minute += 1` → `minute_tick`(환경, 관측, 내장 AI, 교전, 포병, 정찰대, 회복, 종료 판정) → **본 손실 → 접촉 표·잔상 → 진영별 사건·AI 기록**. 끝난 전투의 `step`은 지금처럼 아무것도 하지 않는다(`battle.rs:203-205`): 마지막 분의 갱신은 그 분의 `step`에서 이미 했다.

`restore`는 장부를 바이트에서 읽을 뿐 다시 계산하지 않는다. 바깥 입력(`apply`·`aim`·`set_commander`·`set_manual`)은 `mem`·`seen`·`alive`·`lost`를 고치지 않는다: `spot_now`는 `movement.rs:42-43,80-81`과 `combat.rs:268-269`에서만, `kill`은 `combat.rs:184,192,203,279`·`movement.rs:92`·`support.rs:115`에서만 부른다(grep, `0a3dea3`). 그래서 저장할 수 있는 모든 시점(`new` 뒤, `step` 뒤, 입력 뒤)에 "접촉 표 = 살아 있는 부대의 `mem`"이 성립한다(**inferred**, 복원 검사가 이것에 기댄다 — 5장).

조회가 몇 번이든 해시가 같은 것은 형으로 보장된다: `view`·`resolve`·`tally`는 `&self`이고 `State`에 내부 가변성이 없다. `take_side`는 `Out`만 비운다(`Out`은 상태가 아니다, `battle.rs:99-104`).

#### TS와 관찰 가능한 결과가 달라지는 곳

| # | 어디서 | TS | 코어 | 누가 다루나 |
| --- | --- | --- | --- | --- |
| D1 | L > 0, 접촉 번호 | 갱신 경계에서만 발급. 두 경계 사이에 잠깐 끊겼다 다시 잡힌 접촉은 **같은 번호** | 분마다 발급. 끊겼으면 **새 번호**. 경계 사이에 나타났다 사라진 접촉도 번호를 쓰므로 화면의 번호가 건너뛴다 | Q1. #49가 경계에서 `view`를 굳힌다 |
| D2 | L > 0, 공격 명령 | 번호가 이어지므로 공격이 이어진다 | 경계에서 옛 번호를 풀지 못하면 `aim(None)` → 마지막 칸까지 이동으로 바뀐다 | D1의 결과 |
| D3 | L > 0, 잔상 | 직전 **경계**의 칸과 시각 | 놓친 **분**의 직전 분의 칸과 시각. 경계 사이에 잠깐 끊긴 접촉은 잔상도 하나 남긴다 | Q1 |
| D4 | 실전, 내장 AI가 낸 공격 | `attackContacts`에 없어 `hold`로 보인다(`battle.ts:141`, `fog.ts:116`) | 대상이 접촉 표에 있으면 `Attack { 번호 }`(리플레이 재생과 같다) | Q3. #49 |
| D5 | `nextHexAt` | `prog`·`stepMin`에서 계산 | 틱에서 계산. 코어의 도착은 TS보다 한 틱 이를 수 있다(ADR:418-419) | 3.5 |
| D6 | 놓이지 못한 부대의 칸 | `{q: 0, r: 0}` | `None` | Q7. #49 |
| D7 | L = 0, 리플레이 | — | 뜻하는 차이 없음. 4장의 대조 자료로 정확한 일치를 건다 | |

L > 0에서 번호가 드러내는 것은 "내 진영이 언제 무엇을 잡았다 놓쳤는가"뿐이다(자기 진영의 관측 이력). 한 분 안에서 새로 잡은 접촉들의 번호는 여전히 좌표순이라 적의 편성 순서는 드러나지 않는다(`fog.ts:49`의 목적).

#### `mem`·`seen`·`ghosts`(#47)와 겹치는 사실

- **접촉의 값(칸, 식별 사본)** 은 `mem`과 같은 사실이다. 분 끝에서 `Sight.contacts`의 각 항목은 그 부대의 `mem` 항목과 칸·`ident`가 같고, 개수는 `mem`에 든 살아 있는 부대 수와 같다. 그 시점의 `mem.t`는 모두 `s.t`다(**measured**: 36시간 3판에서 `mem.t ≠ s.t` 0건, `seen`과 `mem`의 어긋남 0건).
- **`mem`에 없는 것**: 접촉 번호, 직전 분의 표(연속 포착의 판정과 잔상의 칸에 쓴다), 본 손실. 와해한 부대는 `mem`에 남지만 접촉 표에는 없다(36시간 한 판에 6~9 부대·분, **measured**).
- **하나로 둘 수 없는 이유**: (1) `mem`은 분 처리 **도중에** 지워졌다 다시 생긴다. `update`에서 포착이 끊겨 지워진 항목이 같은 분의 교전에서 `spot_now`로 다시 들어오면(`vision.rs:59-65,135-145`, `combat.rs:268-269`) `fog.ts`의 규칙으로는 연속 포착이다(두 분 끝에 모두 있다 → 같은 번호, 잔상 없음). 번호를 `Mem`에 넣으면 이때 번호가 끊긴다. (2) 그 분에 와해한 부대의 잔상 칸은 **직전 분**의 칸인데, `mem`은 그 분의 `update`에서 이미 새 칸으로 바뀌었다.
- **엔진 잔상(`s.ghosts`)과 표시 잔상(`sight.ghosts`)**: 같은 규칙에서 나왔지만(90분, 칸이 다시 보이면 지움) 만드는 시점과 대상이 다르다. 엔진 잔상은 `update`에서 `mem`이 지워질 때 생기고 와해한 부대와 위 (1)의 경우에도 생긴다. 36시간 3판의 12,960 진영·분 가운데 119에서 두 목록이 달랐고 모두 엔진 쪽에만 있는 항목이었다(다부동 43, 백마고지 76, 횡성 0, **measured**). 엔진 잔상은 내장 AI가 순서까지 읽는다(ADR:300-302). 합치면 내장 AI의 규칙이 바뀌거나 화면 출력이 TS와 달라진다. #45의 "규칙을 바꾸지 않는다"에 걸리므로 **따로 둔다**.
- 중복은 접촉마다 많아야 10바이트다(칸 2, 식별 사본 8. 접촉은 많아야 진영당 20개 안팎, **measured**). 대신 `view`가 `mem`을 읽지 않아도 된다.

### 1.3 boundary

| 파일 | 내용 | 줄 수(guess) |
| --- | --- | --- |
| `state.rs` | `ContactNo`, `Contact`, `Sight`, `State.sight` | +25 |
| `sight.rs` (새로) | `refresh`(접촉 표·번호·잔상), `count_losses`. `State`를 받는 얇은 함수와, 지어낸 입력으로 부를 수 있는 순수한 `renumber(&mut Sight, 살아 있는 mem 항목들, vis, t)` | 90 |
| `view.rs` (새로) | 출력 형, `Known`(허용 목록), `Battle::view`·`resolve`·`take_side`·`tally`, `deploy_view`, `after_step`(사건·AI 기록 고르기) | 220 |
| `battle.rs` | `new`의 `State` 리터럴과 끝의 `refresh`, `step`의 손실 사본과 끝의 세 호출, `Out`에 진영별 칸 | +25 |
| `save.rs` | 판 번호 둘, `validate`에 `sight` 검사 | +25 |
| `probe.rs`, `lib.rs` | `view.*` 3줄, `pub mod sight; pub mod view;` | +20 |

- **허용 목록**: `view`는 `&State`에서 바로 조립하지 않는다. 한 곳(`Known::of(env, s, side)`)에서 그 진영이 아는 것만 담은 구조체를 만들고 — 자기 부대의 참조, `vis`, `sight`, 목표 주인, 날씨, 자기 손실 — 조립 함수는 `&Known`만 받는다. `fog.ts:24`의 "허용 목록으로 골라 새 객체를 조립한다"를 형으로 옮긴 것이다. 조립 코드에는 상대 `Unit`에 닿을 길이 없다.
- **직렬화**: 코어는 Rust 형과 그 정규 바이트(`Canon`)까지 낸다. serde는 넣지 않는다(`Cargo.toml:10-11`, ADR:306). JSON이나 JS 객체로 바꾸는 일, `"c12"`·`"obj1"`·`{q, r}`·`"rok-reg"` 같은 글자 만들기는 #49의 WASM 경계다. 정규 바이트는 #49가 경계의 전송 형식으로 골라도 되지만 그것은 #49의 결정이다.
- **`core_hashes`**: `view.dabu`·`view.baek`·`view.hoeng` 3줄을 더한다. `battle.*`와 같은 판(`probe.rs:140-149`)에서 60분마다 양 진영의 `view`와 `take_side`의 정규 바이트를 이어 붙인 것의 SHA-256이다. 장부 자체는 상태에 들어 있어 `battle.*`가 이미 덮지만, 출력의 반올림·정렬·`usize` 실수는 상태 해시에 보이지 않는다. 같은 360분 실행에서 두 줄을 함께 내도록 `probe::battle`을 고쳐 `golden.rs`의 시간을 늘리지 않는다.
- **건드리지 않는 것**: `src/components/**`, `app/**`, `e2e/**`, `src/api/**`의 실행 코드, `src/engine/**`의 규칙 파일. 더하는 TS는 대조 자료를 만드는 테스트 파일 하나다(4장).

### 1.4 candidates

**K1. 장부의 자리**

| 후보 | 장점 | 걸리는 점 |
| --- | --- | --- |
| (가) `State`의 마지막 필드 **(권장)** | 저장·복원·해시가 `state_struct!` 한 줄로 따라온다. #48 본문("코어의 상태에 넣고")과 ADR:261 그대로 | `State`가 "규칙의 상태 + 보여 준 것"이 된다 |
| (나) `Battle`의 별도 필드, 저장 바이트의 뒤쪽 구획 | 규칙 모듈(`&mut State`)이 장부에 닿지 못한다 | 저장·복원·검사·해시를 따로 잇는다. `state()`로 꺼내 보는 테스트가 둘로 갈린다 |
| (다) 저장하지 않고 조회 때 `mem`에서 만든다 | 형식이 안 바뀐다 | 번호와 직전 분의 칸이 `mem`에 없다. 불가 |

**K2. 갱신 시점**

| 후보 | 장점 | 걸리는 점 |
| --- | --- | --- |
| (가) `new`의 끝과 `step`의 끝 **(권장)** | 장부가 (설정, 입력)만의 함수다. 실전과 리플레이의 끝 해시가 같다. TS의 L = 0·리플레이 규칙과 같다. ADR:432-433 | L > 0의 실전에서 D1~D3 |
| (나) 기록되는 입력 `Refresh`를 새로 둔다(서버가 경계에서 넣는다) | L > 0에서도 TS와 같은 번호 | 끝 해시가 현실 시각의 경계에 묶인다. `ReplayInput`(`types.ts:265-270`)에 새 종류가 필요해 `GameApi` 계약이 바뀐다. #47의 입력 형식(`replay.rs:17-22`)도 바뀐다 |
| (다) 조회할 때 | TS의 `catchUp`과 겉모습이 같다 | 조회가 상태를 바꾼다. ADR:433 위반 |

**K3. `mem`과의 관계**

| 후보 | 장점 | 걸리는 점 |
| --- | --- | --- |
| (가) 따로 두고 값은 사본, 복원 때 `mem`과 맞춰 본다 **(권장)** | TS와 같은 규칙. `view`가 `sight`만 읽는다 | 접촉당 많아야 10바이트 중복 |
| (나) `Mem`에 번호 필드를 더한다 | 구조체 하나 | 가운데 필드가 바뀐다(끝에 더하는 것이 아니다). 분 도중 지워졌다 다시 든 접촉의 번호가 끊긴다(TS와 다름) |
| (다) 번호만 부대별 배열로 두고 값은 `mem`에서 읽는다 | 중복 없음 | 그 분에 와해한 접촉의 잔상 칸(직전 분의 칸)을 알 수 없다 |

**K4. 출력 형의 모양**

| 후보 | 장점 | 걸리는 점 |
| --- | --- | --- |
| (가) `ShownContact { no, idx, ident: Option<Ident> }` **(권장)** | `Mem`과 같은 꼴이라 옮기는 일이 필드 복사다. 미식별은 `None`이라 실을 자리가 없다. 정규 바이트 7바이트 | `level`이 따로 없다(`ident.is_some()`) |
| (나) `enum { Unidentified { no, idx }, Identified { no, idx, br, ap, en, mv } }` | TS의 판별 유니온(`types.ts:39-53`)과 글자 그대로 같다 | `Ident`를 풀어 다시 적는다. 얻는 보장은 (가)와 같다 |

조립은 (가) `Known`을 거친다 **(권장)** / (나) `view`가 `&State`를 직접 읽는다(짧지만 상대 부대를 읽어도 컴파일된다).

**K5. 직렬화**: (가) Rust 형 + `Canon` **(권장)** · (나) Rust 형만(`view.*` 해시와 바이트 단언을 잃는다) · (다) 코어가 JSON을 낸다(serde 의존성, ADR:306이 기각한 방향).

**K6. 접촉 번호의 형**: (가) `u32`, 글자는 경계에서 **(권장)** · (나) `String "c12"`를 상태에(접촉마다 길이 접두 문자열, 정렬·비교가 문자열).

**K7. 진영별 사건과 AI 기록**: (가) `step` 끝에 골라 `Out`에 쌓는다 **(권장)** · (나) 꺼낼 때 고른다(꺼내는 시점의 시야로 골라져 결과가 달라진다) · (다) #49로 넘긴다(누설 표면이 코어 밖에 남고, `fog.boundary.test.ts`의 교전 사건·AI 기록 사례를 Rust로 옮길 수 없다).

### 1.5 decomposition

검증 가능한 단위와 순서:

| # | 단위 | 끝났다는 증거 | 지시서 |
| --- | --- | --- | --- |
| U0 | 형식 1의 진짜 저장 한 건을 고정(`tests/fixtures/save-v1.hex`). 코드를 고치기 **전에** 지금 코어로 만든다 | 파일이 있고 지금 코어가 그것을 복원한다 | A |
| U1 | `sight::renumber`(순수) + TS 대조 자료 `fog.json` | `fog.test.ts`의 세 사례와 대조 자료가 통과. 형식은 아직 1 | A |
| U2 | `State.sight`, `new`·`step`의 갱신, 본 손실, 판 번호 2·`core-2`, 복원 검사, `state-v2.hex`, `battle.*` 재고정, 고정 리플레이 재고정 | 5장의 결정성 테스트, 옛 형식 거절, `golden_hashes.txt`의 앞 8줄이 그대로 | A |
| U3 | `view.rs`: 출력 형, `view`·`resolve`·`take_side`·`tally`·`deploy_view` | 3.2의 경계 사례 4건, 수 형식 대조 자료 `view.json` | B |
| U4 | 누설 검사(불변식 300분, 두 세계, 추격, 상대 부대 뒤섞기), `view.*` 3줄, ADR | 3.1·3.3의 테스트, `engines`의 네이티브 = WASM. **`state-v2.hex`와 `battle.*` 3줄이 A와 같다** | B |

**권고: 지시서 둘(A → B), 같은 구현자가 차례로.** 한 지시서로도 끝낼 수 있는 크기다(코드 약 400줄, 테스트 약 600줄, guess). 나누는 이유는 검토의 초점과 증거다. A는 되돌리기 비싼 상태 형식이고 증거가 바이트다(끝에만 덧붙였는가, 옛 저장을 거절하는가). B는 신뢰 경계이고 증거가 누설 검사다. B가 상태 바이트를 바꾸지 않았다는 한 줄이 A의 형식이 닫혔다는 확인이 된다(#47의 H5와 같은 방식).

**선행 조건**: A는 #47 단계 C가 병합된 커밋에서 시작한다. C가 만드는 고정 리플레이의 `ruleVersion`·`endHash`를 A가 고쳐야 하고, 둘 다 `probe.rs`·`lib.rs`·`scripts/engines.sh`를 건드린다.

## 2. 형식 판 올리기

`STATE_FORMAT` 1 → 2, `RULE_VERSION` `"core-1"` → `"core-2"` (H1, ADR:430). `dataVersion`은 그대로다(`DataSet`을 건드리지 않는다).

| 닿는 곳 | 바꾸는 것 | 근거 |
| --- | --- | --- |
| `crates/core/src/save.rs:19-20` | 두 상수 | |
| `crates/core/src/state.rs:137-158` | `State`의 끝에 `sight`. 머리 주석(`:1-2`)은 그대로 맞다 | |
| `crates/core/src/battle.rs:168-185` | `State` 리터럴에 `sight: Default::default()`(또는 빈 값) | |
| `crates/core/src/save.rs:70-100` | `validate`에 `sight` 검사(5장) | |
| `crates/core/tests/fixtures/state-v1.hex` | `git mv`로 `state-v2.hex`. **끝에 `sight` 두 진영의 바이트만 덧붙인다**(앞부분은 한 바이트도 바뀌지 않아야 한다 — diff가 추가뿐인지가 증거다) | `layout.rs:1,137` |
| `crates/core/src/tests/layout.rs` | 머리 주석, `state()`에 `sight`(공격측: 미식별·식별 접촉 하나씩과 잔상, `issued` 7 같은 0이 아닌 값, `seen_loss`; 방어측: 빈 값), 테스트 이름 `state_bytes_of_format_2`, `include_str!` 경로 | `layout.rs:24-140` |
| `crates/core/src/tests/save.rs:73` | `with(FORMAT_AT, 2)` → `with(FORMAT_AT, 1)`. 지금 값 2는 새 형식 번호와 같아져 `:68`의 `assert_ne!`에 걸린다 | `src/tests/save.rs:64-82` |
| `crates/core/src/tests/save.rs:74-75` | `b"core-1"` → `b"core-2"`, `with(DATA_AT - 1, b'2')` → `b'1'`. `RULES_AT`·`DATA_AT`는 그대로(글자 수가 같다) | |
| `crates/core/src/tests/save.rs`의 `battle()` | 접촉 표에 번호가 든 상태가 되는지 단언 한 줄(`:29-45`의 전투는 이미 두 수준의 접촉을 가진다) | |
| `crates/core/tests/golden_hashes.txt:9-11` | `battle.*` 3줄 다시 고정(`golden.rs:2`의 명령). **`:1-8`은 그대로여야 한다**(`data` 줄 포함) | |
| `crates/core/tests/determinism.rs` | 판 번호 리터럴은 없다(grep). D3·D7을 넓힌다(5장) | |
| `crates/replay/fixtures/replay-dabu-core-1.json` (#47 C, 이 worktree에 없음) | `git mv`로 `…-core-2.json`, `ruleVersion` → `"core-2"`, `endHash` → 새 값. `dataVersion`·`inputs`·`sides`는 그대로 | wf47 계획 6장(`:724-728`), **inferred** |
| 두 번째 고정 리플레이(백마고지 36시간, C가 만들었다면) | 같은 세 가지 | wf47 계획 `:728`, H6-Q7, **inferred** |
| `crates/replay`의 판 검사와 테스트 | `ruleVersion`을 `rules_core::save::RULE_VERSION`과 견주는지 확인한다. 리터럴 `"core-1"`이 있으면 상수로 바꾼다. 옛 판 기록을 거절하는 테스트의 기대 문자열 | wf47 계획 `:378`, **guess**(C의 코드를 보지 못했다) |
| `scripts/engines.sh` | 고정 리플레이의 파일 이름이 스크립트에 적혀 있으면 새 이름으로 | wf47 계획 `:718`, **guess** |
| `docs/adr/0001-determinism-contract.md:269` | "처음은 1" 옆에 "지금은 2(#48)" — 7.3 | |
| TS 쪽 | **없음.** `engineSim.ts:24`의 `demo-engine-1`과 `src/api/fixtures/replay-dabu-v1.json`은 #49가 바꾼다(#49 본문) | |

host가 C의 병합 커밋에서 `grep -rn "core-1\|state-v1\|STATE_FORMAT\|RULE_VERSION" crates scripts docs src`로 이 표를 다시 맞춰 볼 것을 권한다(지금 커밋에서의 결과는 위 표의 코어 쪽 행과 같다, **measured**).

**옛 형식 거절 테스트** (`src/tests/save.rs`)

- `a_save_of_format_1_is_refused`: `save-v1.hex`(U0에서 고정한 진짜 `core-1` 저장) → `RestoreError::Format`. 패닉이 아니다.
- `an_old_save_is_not_raised_to_an_empty_ledger`: 새 저장에서 `sight`의 바이트(맨 끝, 길이는 `put(&s.sight)`로 안다)를 잘라 낸 사본 → `Decode(Short)`. 같은 사본의 머리를 형식 1·`core-1`로 고치면 `Format`. 형식만 1이면 `Format`, 규칙 판만 `core-1`이면 `Rules`.
- 고정 리플레이: `ruleVersion: "core-1"`인 기록을 `rules-replay`가 거절한다(C가 만든 거절 테스트의 기대값만 바뀐다).

## 3. 테스트 이식 계획

상태를 직접 고치는 것은 `crates/core/src/tests/`(지금의 `kit.rs`를 쓴다), 공개 API만 쓰는 것은 `crates/core/tests/`에 둔다(`tests/mod.rs:1`). 새 파일은 `src/tests/sight.rs`(A)와 `src/tests/view.rs`(B)다.

`kit.rs`에 더할 것: `mini`의 시드를 인자로(지금 1 고정, `kit.rs:32`), 안개 날씨 판(`fog`는 이미 있다, `kit.rs:46-48`), 그리고 테스트용 구동기 `Driver`: 접촉 번호로 공격 명령을 내고(`resolve` → `apply`), `step`마다 공격 중인 부대를 새 접촉 표로 `aim`한다(`refreshAll`, `battle.ts:34-46`). 서버가 할 일의 가장 작은 흉내이고 #49가 진짜를 만든다.

### 3.1 `fog.engine.test.ts` (3건) → `src/tests/view.rs`

| TS | Rust | 옮기는 법 |
| --- | --- | --- |
| `invariants: a 300-minute engine battle … (L=0, 1)` (`:15-79`) | `invariants_each_side_is_shown_only_what_it_observes` | 다부동, 같은 편성(국군 연대 2·M3 1·수색 1 대 북한군 연대 2·76mm 1·수색 1, `:17-18`)을 `build_roster` + `auto_deploy`로, 양쪽 내장 AI, 300분. 분마다 양 진영에 3.3의 검사. 끝에 "양쪽 모두 접촉을 봤다"와 "잔상을 한 번 이상 대조했다". L의 두 값은 한 건이 된다(코어에 지연이 없다) |
| `two worlds: a far enemy unit the attacker never sees …` (`:123-134`) | `two_worlds_a_unit_never_seen_changes_no_view` | 백마고지 작은 판 둘(`:84-99`, 숨은 부대의 병과·정원·자리가 다르다), 120분, 공격측 각본(`:116-121`: 3분 사격, 5분 이동, 8분 접촉 공격). 분마다 공격측 `view`와 `take_side`의 **정규 바이트**가 같다. 숨은 부대의 `seen`은 끝까지 0, 사격·공격 명령은 받아들여졌다 |
| `chase: once the attack target leaves the ledger …` (`:136-154`) | `chase_a_lost_target_tells_nothing_more` | 같은 판, 대상이 T-34. 1분에 동쪽으로, 60분에 두 세계가 다른 곳으로. 공격측 바이트가 같다, 대상의 끝 자리는 다르다, 접촉 표에서 빠진 분 < 60, 그 뒤로 다시 들지 않는다, 추격 부대의 끝 명령이 공격이 아니다 |

TS의 각본은 지연 1초라 명령이 1분 뒤에 반영된다. Rust는 그 분에 바로 넣는다. 단언은 모두 두 세계의 같음과 전제 조건이라 시점 차이에 기대지 않는다(**inferred**).

### 3.2 `fog.boundary.test.ts` (4건)

| TS | Rust | 파일 | 옮기는 법 |
| --- | --- | --- | --- |
| `F-1: an enemy that retreats out of sight in the minute of the assault …` (`:47-70`) | `f1_a_retreat_in_the_minute_of_the_assault_is_shown_where_it_was_observed` | `view.rs` | 안개 날씨, u2는 사기 10·진지 540분. 접촉 번호로 u1·u3이 공격. 한 분 뒤: u2의 실제 칸이 (24,11)이 아니고 `vis`에 없다(전제). 접촉은 하나이고 번호가 같고 칸이 (24,11)·`en`이 참이며 값이 `mem`의 사본이다. `view`의 어느 칸도 u2의 실제 칸이 아니다. u3의 `toward`는 (24,11). 교전 사건은 `Engagement { at: 1, idx: (24,11), unit: u1 }` 하나 |
| `F-2 (C4): a hit on an enemy that left my sight this minute …` (`:78-95`) | `f2_losses_of_an_enemy_out_of_sight_are_not_counted` | `sight.rs` | `seen_loss`를 799로 맞추고(`:73-76`) u2를 시야 밖으로, 포병에 관측 없는 임무를. 한 분 뒤 u2의 `lost`가 늘었고 `seen`은 0, `seen_loss`는 799 그대로 |
| `F-2 (C4): an enemy first spotted and broken in the same minute …` (`:97-114`) | `f2_an_enemy_spotted_and_broken_in_one_minute_is_counted` | `sight.rs` | u2를 옆 칸으로, 병력을 와해 직전으로, u1에 공격 명령. 한 분 뒤 u2는 와해, `seen`은 0이 아님, 접촉 표는 비고, `seen_loss / 800`은 1 |
| `a built-in AI attack is logged at the ledger hex it aimed at (or none) …` (`:118-141`) | `an_ai_attack_is_noted_at_the_ledger_hex_or_nowhere` | `view.rs` | 공격측 내장 AI, 20분. `take_side`의 `AiNote` 가운데 공격은 u1 하나, 그때 대상의 실제 칸은 (24,11)이 아니고, 기록의 칸은 없음이거나 (24,11) |

B에서 `view`를 거친 단언 한 줄씩을 더한다: F-2 두 건의 `score[0].enemy_losses`가 0과 1.

### 3.3 안개 누설 검사를 Rust에서 거는 법 (수용 기준 1)

내장 AI끼리의 전투를 돌리며 **분마다 양 진영의** 출력을 본다(3.1의 첫 테스트). 한 번의 검사:

1. 접촉 수 = 상대 부대 가운데 살아 있고 `seen > 0`인 수(`fog.engine.test.ts:39`).
2. 접촉마다(장부의 `unit`으로 되짚는다. 테스트는 크레이트 안이라 볼 수 있다): 그 부대는 상대편이고 살아 있고 `seen`이 `ident`가 있으면 2·없으면 1이며, 칸과 `ident`가 그 부대의 `mem` 항목과 같다(`:40-52`). 실제 부대의 지금 칸·병력과는 견주지 않는다.
3. 잔상의 칸은 그 `minute`에 기록해 둔 접촉 칸 가운데 하나다(`:55-62`).
4. `visible` = `vis`(`:63`).
5. 사건의 부대는 내 부대다. 적의 후퇴에는 부대가 없다(형이 보장한다, `:64-67`).
6. 출력의 디버그 글(`{:?}`)에 상대 부대의 id(따옴표째)와, 내 부대와 겹치지 않는 상대 부대 이름이 없다(`:30-36`). `typeId`는 Rust 출력에 글자로 없으므로 대신 "출력의 모든 `String`은 내 부대의 것"을 본다.

여기에 TS에 없는 검사 하나를 더한다. 싸고, `view` 함수 자체를 겨눈다:

- `the_view_does_not_read_the_enemy_units`: 전투 도중의 상태 사본에서 **상대 부대를 전부 뒤섞는다**(칸, 병력, 사기, 탄약, 진지, 명령, 이름). `view(side)`의 정규 바이트가 그대로다. 상대 부대를 읽는 줄이 하나라도 있으면 깨진다.
- `deploy_view`: 인자가 자기 진영뿐이라 두 세계 테스트 대신 "돌려준 부대가 받은 부대와 id·개수가 같다" 한 건이면 된다.

### 3.4 "미식별 접촉에는 위치 말고 다른 정보가 없다" (수용 기준 2)

**형으로 보장한다.** `ShownContact`의 필드는 `no`, `idx`, `ident: Option<Ident>` 셋이고, 미식별은 `ident`가 `None`이다. `None`에는 실을 자리가 없다. 테스트는 이것이 조용히 깨지지 않게 못을 박는다:

- `an_unidentified_contact_is_a_number_and_a_hex`: `let ShownContact { no, idx, ident } = c;`로 필드를 빠짐없이 푼다(필드가 늘면 컴파일이 깨진다). 미식별 접촉의 정규 바이트가 **7바이트**(`u32` + `u16` + 0)다. `fog.test.ts:38`·`fog.engine.test.ts:49-51`의 "키가 정확히 셋"에 대응한다.
- 수준과 사본의 대응(`seen` 1 ⇔ `None`)은 3.3의 2번이 분마다 본다.

### 3.5 부동소수 차이로 기대값이나 전제가 달라질 수 있는 사례

| 사례 | 무엇이 다를 수 있나 | 대책 |
| --- | --- | --- |
| F-2의 `str: 12.01` (`fog.boundary.test.ts:104`) | 0.01은 `Fx`로 정확하지 않고, "그 분에 와해"는 첫 분의 손실이 0.01%p 이상이어야 선다. 돌격의 분당 손실은 최소 0.0025다(ADR:110) | 병력을 `BREAK_STR`(`coef.rs:54`) + 1 raw로 둔다. 전제(`alive == false`)를 단언한다 |
| F-1의 후퇴 칸 | 후퇴할 칸은 난수가 든 점수로 고른다(ADR 적용 표 `combat.ts:35-37`). 코어가 고른 칸이 보이는 칸이면 전제가 서지 않는다 | (25,11)을 적지 않는다. "관측 칸이 아니고 보이지 않는다"를 전제로 단언하고, 서지 않으면 시드를 바꾼다(`mini`의 시드 인자) |
| 추격의 "60분 전에 놓친다" | 이동 도착이 TS보다 한 틱 이를 수 있다(ADR:418-419) | 부등식(`< 60`)이라 여유가 있다. 전제로 단언한다 |
| `seenLoss` | TS는 실수 차의 합, 코어는 `Fx` 차의 합(정확). 800의 배수 바로 앞뒤에서 점수가 한 분 어긋날 수 있다 | 이식 테스트는 799 + 큰 손실이라 닿지 않는다. 대조 자료는 1/4 단위 값만 쓴다(4장) |
| `ammo10`, `morale`, `men` | TS는 실수 곱 뒤 반올림, 코어는 `Fx`. 정확히 x.5가 아닌 한 같다 | 대조 자료는 1/4 단위 값만 쓴다(4장) |
| `next_hex_at` | 식이 다르다(D5) | TS와 대조하지 않는다. 대신 성질로 건다: `next_hex_at_is_the_minute_the_unit_arrives` — 내장 AI 전투에서 `next_hex_at = m`인 부대의 칸이 정확히 m분 끝에 바뀐다(도중에 멈추거나 경로가 바뀐 부대는 뺀다) |

### 3.6 권장(수용 기준 밖): `fog.test.ts`와 `leaks.test.ts`에서

`fog.ts`의 단위 규칙을 직접 적은 것이라 `renumber`의 테스트로 그대로 쓸 수 있다(A, `sight.rs`).

| TS | Rust |
| --- | --- |
| `a contact keeps its number while seen, changes level in place, and is retired when lost` (`fog.test.ts:33`) | `a_contact_keeps_its_number_and_a_new_sighting_gets_a_new_one` |
| `a ghost goes only when its hex is seen again or 90 minutes pass` (`:61`) | `a_ghost_goes_when_its_hex_is_seen_or_after_90_minutes` (90분에 남고 91분에 없다) |
| `an enemy lost on a hex we still watch leaves no ghost` (`:80`) | `a_contact_lost_on_a_watched_hex_leaves_no_ghost` |
| `events are picked by what the side saw then, numbered per side` (`:88`) | `events_are_picked_by_what_the_side_saw` (B. 번호는 서버 몫이라 뺀다) |
| `F-4: contacts first seen together are numbered by place, not by the enemy's roster order` (`leaks.test.ts:85`) | `contacts_first_seen_together_are_numbered_by_place` + 같은 칸의 둘은 `mem`의 순서 |

## 4. TS와의 대조

전투 전체로는 걸 수 없다. TS 엔진과 코어의 전투 상태는 수 형식 때문에 갈린다(ADR:13-14, 421). 걸 수 있는 것은 **입력을 같게 만들 수 있는 순수한 부분**이다.

**(1) 장부 함수 — 정확한 일치를 건다 (A, 필수)**

`fog.ts`의 `refresh`가 읽는 것은 `t.ledger[side]`(순서 있는 표), `t.time`, `t.visible[side]`, `t.width`뿐이다(`fog.ts:45-66`). 모두 정수다. 그래서 **지어낸 분 단위 입력열**을 TS와 Rust에 똑같이 먹일 수 있다.

- 생성기: `src/api/fake/fog.core-fixtures.test.ts`(새 파일). `core-fixtures.test.ts`(`src/engine/core-fixtures.test.ts:133-139`)와 같은 구조다: 평소에는 파일이 지금 TS가 낸 값과 같은지 보고, `UPDATE_CORE_FIXTURES=1`이면 다시 쓴다. `src/engine`에 두지 않는 이유는 엔진 코드가 `@/api`를 가져오지 못하게 한 린트 규칙이다(`src/engine/boundary.test.ts:30-35`. 테스트 파일에도 걸리는지는 구현자가 확인한다, **guess**).
- 내용(`crates/core/tests/fixtures/fog.json`): 시드 난수로 만든 입력열 수십 개. 한 걸음 = [분, 장부 항목들(들어 있는 순서대로 부대·칸·식별 사본), 보이는 칸들, 손실들(부대·늘어난 양 × 4·그 분에 관측했는가)]. 부대는 열둘 안팎, 칸은 좁은 구역(같은 칸이 자주 나오게), 분은 대개 +1이고 가끔 크게 뛴다(90분 경계). 기대값 = 그 걸음 뒤의 접촉(번호·칸·사본), 잔상(칸·분), `issued`, `Math.floor(seenLoss / 800)`.
- Rust(`tests/parity.rs`): 같은 입력열을 `sight::renumber`와 손실 합에 먹여 걸음마다 **정확히** 같은지 본다. 걸리는 것: 번호의 발급 순서, 같은 칸의 동점 순서, 끊긴 뒤의 새 번호, 잔상이 생기는 순서, 90분째와 91분째, 보이는 칸의 잔상 지우기.
- 손실은 1/4 단위라 TS의 실수 합도 정확하다.

**(2) 내 부대의 수 형식 — 손으로 만든 상태로 (B, 권장)**

`view.json`: 백마고지의 작은 판에서 부대의 `str`·`org`·`ammo`(1/4 단위), `ent`, `retreatAt`, `patrol.eta`, `emplaced`를 손으로 정한 사례 수십 건. TS는 `EngineSim.save` → 고침 → `restore` → `truth().units`(`fog.boundary.test.ts:40-44`의 방법)로 `strength`·`morale`·`ammo × 10`·`entrench`·`status`·`patrol.returnsAt`을 낸다. Rust는 같은 값을 `State`에 넣고 `view`의 `OwnUnit`과 견준다. `nextHexAt`은 뺀다(D5).

**(3) 걸지 않는 것**

- 짧은 각본 전투의 접촉 목록: 교전이 한 번 들어가면 난수 뒤의 값이 갈린다. 움직이지 않는 판의 포착 수준은 이미 #47의 `knowledge.rs`와 `vision.json`이 건다(`tests/knowledge.rs`, `parity.rs:323-336`).
- 사건 고르기: 입력(원 사건, 시야)이 정수이므로 (1)에 얹을 수 있지만, `recordEvents`는 `Truth.units`의 모양에 묶여 있어 지어내는 비용이 크다. 3.6의 단위 테스트로 충분하다(**inferred**).

#55에서 TS 엔진과 `fog.ts`가 없어지면 생성기 테스트도 없어지고 JSON은 고정 자료로 남는다(다른 대조 자료와 같다).

## 5. 결정성

`crates/core/tests/determinism.rs`(공개 API)와 `src/tests/save.rs`에 더한다.

| # | 테스트 | 무엇을 보나 |
| --- | --- | --- |
| S1 | `d3` 넓히기(`determinism.rs:125-154`) | 읽는 쪽 전투가 분마다 양 진영 `view`, `resolve`(있는 번호·없는 번호), `tally`, `take_side`를 부른다. 한 번도 조회하지 않은 전투와 분마다 해시가 같다. 조회를 두 번 한 `view`의 바이트도 같다 |
| S2 | `d7` 넓히기(`:156-177`) | 저장 시점(120분)의 전제에 "양 진영의 `issued > 0`, 접촉과 표시 잔상이 있다, `seen_loss > 0`"을 더한다. 복원한 전투와 이어 간 전투가 60분 뒤 해시가 같고, 그 사이 **분마다 양 진영 `view`의 바이트가 같다**(새 접촉이 같은 번호를 받는다). 그 60분 동안 `issued`가 늘었다(헛돌지 않음) |
| S3 | `d4_d8`(`:181-197`) 그대로 | 36시간 3판을 0·37분과 매시 복원해 같은 바이트. `sight`가 든 정상 상태를 복원 검사가 하나도 거절하지 않는다는 증거다 |
| S4 | `a_battle_comes_back_as_it_was`(`src/tests/save.rs:54`) | 지금 단언(`back.s == b.s`, 바이트 같음)이 `sight`를 덮는다. 전제에 접촉 번호가 있음을 더한다 |
| S5 | `every_changed_byte_is_noticed`(`src/tests/save.rs:102`) 그대로 | `sight`의 바이트 하나를 바꾸면 거절하거나 다른 해시다. 패닉하지 않는다 |
| S6 | 2장의 옛 형식 거절 두 건 | |
| S7 | `sight`의 거절 사례(아래)를 `states_no_battle_can_hold_are_refused`(`src/tests/save.rs:121`)에, 거절하지 않는 사례를 `odd_states_of_real_battles_are_kept`(`:182`)에 | 한 군데만 틀린 사본을 복원이 `Invalid("sight…")`로 돌려준다. 접촉의 칸이 부대의 지금 칸과 다른 저장은 복원된다 |

**복원 검사에 더할 것** (`save.rs`의 `validate`, 진영마다). H4의 원칙대로 정상 전투가 만들 수 없는 것만 거절한다.

- 접촉: `unit`이 있는 부대이고 상대편이며(`is_foe`, `save.rs:106-108`) **살아 있다**. `unit`이 겹치지 않는다. `1 ≤ no ≤ issued`이고 `no`가 겹치지 않는다. 칸 번호가 줄어들지 않는 순서다.
- 접촉 표와 `mem`이 같은 사실이다: 접촉마다 `mem[unit]`이 있고 칸과 `ident`가 같다. 접촉 수 = `mem`에 든 살아 있는 부대 수. (`seen` ⇔ `mem` 검사와 같은 종류다, `save.rs:146-157`. 1.2에서 보인 대로 저장할 수 있는 모든 시점에 성립하고 S3이 실제 상태로 확인한다.)
- 잔상: 칸이 지도 안, `0 ≤ t ≤ s.t`, `t`가 4의 배수.
- `seen_loss`: `0 ≤ seen_loss ≤ 상대 진영의 lost`(본 손실은 상대 손실의 일부다. `Fx` 덧셈이 정확하므로 늘 성립한다).

**검사하지 않는 것**(정상 상태에서 참이지만 필요 없거나, 거절하면 안 되는 것): 같은 칸 접촉의 순서가 `mem`의 순서인가(값이 같은 사실이 아니라 이력이다) · 잔상의 나이 ≤ 90분, 잔상 칸이 보이지 않는가(분 끝에는 참이지만 규칙이 다음 갱신에서 스스로 지운다) · 접촉의 칸이 부대의 지금 칸인가(다르다 — `fog.boundary.test.ts`의 F-1이 그 경우다) · `issued`와 접촉 번호의 최댓값이 같은가(번호는 끊긴 접촉이 쓰고 사라진다).

S7의 사례: 접촉의 `unit`을 자기편으로 / 와해한 부대로 · `no = 0` · `no > issued` · 같은 `no` 둘 · 칸을 `mem`과 다르게 · `mem`에 든 살아 있는 부대 하나를 접촉 표에서 뺌 · 잔상 `t = s.t + 4` · 잔상 `t = 1` · `seen_loss`를 상대 손실보다 크게.

## 6. 검증 계획

| 수용 기준 (#48) | 검사 | 지시서 |
| --- | --- | --- |
| 1. 안개 누설 검사를 Rust 테스트로 옮겨 통과 | 3.1의 `invariants_…`(300분, 분마다 양 진영, 3.3의 여섯 가지) + `the_view_does_not_read_the_enemy_units` + 두 세계·추격. 헛돌지 않음: 양쪽이 접촉을 봤다, 잔상 대조 ≥ 1 | B |
| 2. 미식별 접촉에는 위치 말고 다른 정보가 없다 | 3.4: 형(`Option<Ident>`) + 7바이트 단언 + 수준 ⇔ 사본(분마다) | B |
| 3. `fog.engine.test.ts`·`fog.boundary.test.ts`의 경우를 모두 다룬다 | 3.1의 3건과 3.2의 4건. 이름 대응표를 보고서에 싣는다 | A(F-2 둘) + B(다섯) |
| 4. 장부를 포함한 상태가 저장·복원 뒤에도 같은 해시 | 5장 S2·S3·S4, `state-v2.hex` | A |
| #48 본문: 배치 단계에서 상대 정보를 내보내지 않는다 | `deploy_view`의 인자가 자기 진영뿐(형) + 테스트 한 건 | B |
| ADR:432-433 (#48 판별 기준) | 다음 번호·연속 접촉·잔상·손실이 상태와 해시에(S2, `state-v2.hex`) · 장부는 규칙이 진행될 때만(S1) · 같은 칸의 순서는 안정 정렬(대조 자료 `fog.json`) | A |
| H1: 형식 2·`core-2`, 옛 저장 거절, 빈 장부로 올리지 않음 | 2장의 두 테스트, 고정 리플레이의 판 거절 | A |
| 공통: 네이티브 = WASM | `battle.*`(장부 포함) + `view.*` 3줄 + 고정 리플레이의 끝 해시 | A + B |
| 공통: 정수·고정소수점만 | clippy `float_arithmetic`, 금지 목록 grep(`engines.sh:10-14`) | 둘 다 |
| 공통: 화면 컴포넌트를 고치지 않는다 | `git diff --stat`에 `src/components`·`app`·`e2e`가 없고 `src/api`에는 테스트 파일 하나뿐 | 둘 다 |
| 다섯 검사 | `npm run typecheck` · `npm run lint` · `npm run test` · `npm run engines` · `npm run e2e` (`.routing/repo_checks.json`, `required_by: repository`) | 지시서마다 |

성능: 분마다 더하는 일은 진영당 접촉 수(≤ 20 안팎)에 비례하는 정렬 하나와 부대 수만큼의 `Fx` 사본이다. 36시간 한 판의 1초 목표(PRD 12장)에 닿을 크기가 아니라고 보지만(**guess**) A의 구현자가 #47 C의 측정 명령으로 한 번 다시 재서 앞뒤 값을 보고서에 적는다.

반대 증명(구현자가 한 번 해 보고 출력만 보고서에 남긴다. 커밋하지 않는다):

- `renumber`의 안정 정렬을 `mem`에 든 순서의 역순으로 넣으면 `fog.json` 대조가 깨진다.
- `view`의 접촉 칸을 부대의 지금 칸(`units[c.unit].idx`)으로 바꾸면 F-1과 `the_view_does_not_read_the_enemy_units`가 깨진다.
- `step` 끝의 `refresh`를 빼고 `view` 안에서 부르게 하면(컴파일되게 `&mut self`로) S1이 깨진다.
- `sight`의 검사 한 줄을 빼면 S7의 해당 사례가 복원된다.

**testing_mode 권고: A, B 모두 `test_first`.** 기대값이 구현보다 먼저 있다: `fog.ts`와 그 테스트의 단언, TS가 낸 대조 자료(`fog.json`, `view.json`), ADR의 바이트 표. 테스트 이음매도 준비돼 있다(`kit.rs`, `parity.rs`, `layout.rs`의 고정 바이트). A에서 뒤에야 나오는 값은 `battle.*` 3줄과 고정 리플레이의 `endHash`뿐이고 이 둘은 회귀를 잡는 고정값이다. `preserve_behavior`는 맞지 않는다: 지킬 기존 Rust 동작은 "앞 8줄의 해시가 그대로"뿐이고 그것은 검사 항목으로 충분하다.

## 7. 되돌리기 비싼 결정, 열린 질문, ADR 보완

### 7.1 되돌리기 비싼 결정

| # | 결정 | 바꾸면 |
| --- | --- | --- |
| R1 | 형식 2의 `sight` 레이아웃(필드, 순서, 형) | 형식 번호·규칙 판을 다시 올리고 고정 바이트·`battle.*`·고정 리플레이를 다시 고정한다. M3부터는 DB의 스냅샷도 |
| R2 | 갱신 시점 = `new`의 끝과 `step`의 끝 (K2) | 접촉 번호의 뜻이 바뀐다. 규칙 판. Q1의 답이 이것을 정한다 |
| R3 | 접촉 번호: 진영별 `u32`, 1부터, 좌표순 발급, 같은 칸은 `mem`의 순서 | 규칙 판. 리플레이의 진영 시야가 달라진다 |
| R4 | 잔상의 시각 = 직전 분 경계, 칸 = 직전 분의 접촉 칸 | 규칙 판 |
| R5 | 본 손실의 귀속 = 분 끝의 `seen`(그 분에 와해한 부대 포함) | 규칙 판. 전투 중 점수가 달라진다 |
| R6 | 엔진 잔상과 표시 잔상을 따로 둔다 | 합치려면 내장 AI의 규칙 변경(#45 경계 밖) |
| R7 | 출력의 수 형식(`ammo10`, 반올림, `next_hex_at`, 칸 번호) | 상태 해시에는 닿지 않는다. `view.*` 기준 해시와 #49의 화면·e2e 기대값을 고친다 |
| R8 | `aim`은 바깥 입력 (Q2) | 코어가 스스로 고치게 하면 입력 형식과 고정 리플레이가 바뀐다 |

### 7.2 열린 질문 (권장안 포함)

- **Q1. L > 0의 실전에서 접촉 번호와 잔상이 TS와 달라지는 것(D1~D3)을 받아들이는가?**
  권장: 받아들인다. 장부가 해시에 들어가는 이상 갱신 시점은 (설정, 입력)만의 함수여야 한다. 리플레이 계약이 이미 "진영 시야는 지연 0 규칙으로 다시 만든 것"이라고 적는다(`types.ts:273`, `replayPlayer.ts:8-9`). 대안은 K2의 (나)이고 `GameApi` 계약(`ReplayInput`)을 바꿔야 한다. 받아들이면 #49에 넘길 일: 서버가 갱신 경계에서 `view`의 `contacts`·`ghosts`·`score[0].enemy_losses`와 번호 → (부대, 칸) 표를 굳혀 다음 경계까지 쓴다. 지연에 기대는 TS 테스트(`fog.e2e.test.ts`, `leaks.test.ts`, `delay.test.ts`)의 기대값은 #49에서 다시 본다.
- **Q2. `aim`을 계속 바깥 입력으로 두는가(코어가 갱신 때 공격 목표 칸을 스스로 고치지 않는가)?**
  권장: 바깥 입력으로 둔다. #47의 입력 형식과 고정 리플레이가 그대로다. 그리고 L > 0에서는 서버가 **굳힌 화면의 칸으로** 고쳐야 한다. 코어가 분마다 고치면 화면보다 새로운 적 위치가 내 부대의 경로로 드러난다. 코어가 주는 것은 `resolve`다.
- **Q3. 내장 AI가 낸 공격 명령을 내 부대의 명령으로 어떻게 보이나(D4)?**
  권장: 코어는 리플레이의 규칙 하나만 구현한다(대상이 접촉 표에 있으면 `Attack { 번호 }`). 실전 화면을 TS처럼(`hold`) 둘지는 #49가 서버의 `attackContacts`로 정한다. L > 0에서는 서버가 이 칸을 자기 표로 덮어야 한다: 경계 사이에 끊겼다 다시 잡힌 대상의 새 번호가 명령 표시로 먼저 보이면 옛 번호와 같은 부대임이 드러난다(#49에 적어 넘긴다). 내장 AI의 공격은 대상이 `mem`에서 빠지는 분에 스스로 풀리므로(`combat.rs:228-229`) 이 문제가 없다.
- **Q4. 끝난 전투의 판정(`verdict`의 문턱 7·2, 기권, 순위 반영, `fog.ts:198-218`)은 어디에 두나?**
  권장: 코어는 수만 낸다(`tally`). 판정은 기권·전투 종류와 섞여 있어 서버에 둔다(#49). 문턱을 코어의 규칙으로 올릴지는 M3에서 서버를 만들 때 다시 본다.
- **Q5. 진영별 사건 고르기와 AI 기록의 칸을 #48에 넣는가?**
  권장: 넣는다. #48 본문의 목록(번호, 정렬, 잔상, 손실 귀속)에는 없지만 `BattleSync`에 `events`가 있고, 수용 기준 3의 사례 둘(F-1의 교전 사건, AI 기록의 칸)이 이것 없이는 Rust로 옮겨지지 않는다. 상태에는 넣지 않는다.
- **Q6. 이름.** 권장 `sight`/`Sight`. `fog`는 날씨의 안개(`WxKind::Fog`, `kit.rs:46`의 `fog`)와 겹치고, `ledger`는 코어 주석이 `mem`을 가리키는 말이다(`vision.rs:1-2`).
- **Q7. 놓이지 못한 부대의 칸(D6).** 권장 `None`. `{0,0}`으로 바꿀지는 경계(#49)가 정한다.
- **Q8. TS 대조 자료의 생성기를 `src/api/fake/`에 테스트 파일로 더해도 되는가?** 권장: 된다. 실행 코드는 0줄이고 화면과 무관하다. 안 된다면 `fog.json`을 한 번 만들어 고정 자료로만 두는 길이 있지만 "지금 TS가 낸 값"이라는 검사를 잃는다.
- **Q9. 지시서를 둘로 나누는가(1.5)?** 권장: 둘(A → B).
- **Q10. `resolve`가 돌려주는 부대 번호.** `resolve`는 상대 부대의 `UnitIx`를 돌려준다(서버가 `Command::Attack`의 `target`을 만드는 데 쓴다, `replay.rs:11`). 브라우저에서 가짜 서버가 도는 M2에서는 어차피 같은 프로세스지만, M3에서는 이 함수의 결과가 응답에 실리지 않게 해야 한다. 권장: 지금은 문서 주석으로 적고, 강제는 M3의 서버 설계에서 한다.

### 7.3 ADR에 더할 줄

- **결정 4 "넣는 것"**(ADR:261): "진영별 시야 장부 `sight`: 접촉 표(부대, 접촉 번호, 관측 사본), 발급한 번호의 수, 표시 잔상, 본 손실." **"넣지 않는 것"**(ADR:262): "진영별로 고른 사건과 AI 기록(`Out`), 갱신 나이 같은 현실 시각, 사건 번호."
- **상태의 머리**(ADR:269): "형식 번호는 지금 2다(#48, 규칙 판 `core-2`)."
- **복원**(ADR:282-292): "시야 장부: 접촉은 살아 있는 상대 부대이고 번호는 1 이상 `issued` 이하이며 겹치지 않는다. 접촉 표는 `mem`의 살아 있는 항목과 칸·식별 사본이 같다. 표시 잔상의 시각은 분 경계다. 본 손실은 상대 손실을 넘지 않는다." 거절하지 않는 목록에: "접촉의 칸이 부대의 지금 칸과 다름."
- **적용 표**에 행을 더한다(#46 검토가 빠졌다고 한 자리 포함):

| TS | 옮기는 법 |
| --- | --- |
| `fog.ts:41` `byPlace` | 칸 번호 오름차순 안정 정렬(행 → 열과 같다). 같은 칸은 `mem`에 든 순서 |
| `fog.ts:51` `c${++issued}` | `u32`, 진영별, 1부터. 글자는 경계에서 |
| `fog.ts:60-61` 잔상 | `t` = 직전 분 경계의 틱. `<= 90`분 → `<= 360`틱 |
| `fog.ts:101-102` `drop` | `Fx`의 차를 더한다(정확) |
| `fog.ts:165,188-189` `Math.floor(lost / 800)` | `lost.raw() / (800 << 32)` |
| `fog.ts:205` `Math.round(t.lost[s])` | `lost.round()` |
| `engineSim.ts:280-291` | 1.1의 `OwnUnit` 표. 탄약은 1/10회 단위의 정수(R8) |

- **뒤 이슈의 판별 기준**(ADR:432-435)에: "#48: 장부는 `new`의 끝과 `step`의 끝에서만 고친다. 같은 분의 바깥 입력은 그 뒤다. 엔진 잔상(`ghosts`)과 표시 잔상(`sight.ghosts`)은 다른 사실이다." "#49: 지연이 있는 실전의 갱신 경계는 서버가 코어의 출력을 굳혀서 만든다. 굳힌 것보다 새로운 접촉 번호·칸을 응답에 섞지 않는다."

## 8. #49에 넘기는 것 (이 이슈가 하지 않는 일)

- 출력 형 → `BattleSync`·`ReplayFrame`의 JSON(글자 id, `{q, r}`, `"c12"`, 탄약 ÷ 10, `mapWidth`, `sunsetAt`, `remainingMin`).
- 서버의 일: 사건 번호와 커서, `command_failed`, `attackContacts`와 `aim`을 내는 시점, L > 0의 굳힌 화면(Q1), `enemy.ageMs`·`refreshMs`, 판정과 순위(Q4).
- 리플레이 재생의 저장점: 상태 바이트 하나면 장부까지 든다. 지금 TS의 `fogs` 사본(`replayPlayer.ts:14,31,39`)은 필요 없어지고 입력 커서만 따로 맞춘다(#47 자문의 마지막 주장).
- D4·D6의 화면 기대값.

## 9. 측정 기록

**measured** — `/tmp/wf48-plan/probe/src/main.rs`(일회성). 기준 커밋의 코어를 그대로 컴파일하고, 바깥에서 `Battle::state()`만 읽어 `fog.ts`의 지연 0 규칙을 흉내 냈다. `probe::auto_setup`, 시드 12345, 크레딧 100, 양쪽 내장 AI, 36시간, 한 번 실행(세 판 합쳐 2.4초).

| | 다부동(국군 대 북한군) | 백마고지(국군 대 중공군) | 횡성(중공군 대 국군) |
| --- | --- | --- | --- |
| 진영별 발급한 번호 | 109 / 339 | 143 / 323 | 132 / 281 |
| 한 진영의 접촉 수 최대 | 18 | 20 | 15 |
| 같은 칸의 이웃한 접촉 쌍(진영·분 합) | 3,314 | 3,958 | 2,094 |
| 분 끝에 `mem.t ≠ s.t`인 항목 | 0 | 0 | 0 |
| 분 끝에 `seen`과 `mem`이 어긋난 부대 | 0 | 0 | 0 |
| `mem`에 남은 와해 부대(부대·분) | 8 | 9 | 6 |
| 엔진 잔상 = 표시 잔상인 진영·분 / 다른 진영·분 | 4,277 / 43 | 4,244 / 76 | 4,320 / 0 |
| 다를 때 엔진에만 있는 항목 / 표시에만 있는 항목(항목·분) | 43 / 0 | 76 / 0 | 0 / 0 |
| 같은 (칸, 분)의 표시 잔상이 둘 이상인 진영·분 | 917 | 1,223 | 349 |
| 본 손실 / 상대의 실제 손실(공격측) | 5,092 / 5,150 | 6,736 / 6,884 | 3,468 / 3,518 |
| 본 손실 / 상대의 실제 손실(방어측) | 2,520 / 2,553 | 2,767 / 2,773 | 5,924 / 6,043 |

- 같은 (칸, 분)의 잔상이 여럿 나오는 것은 TS도 같다(지우지 않는다, `fog.ts:60`). 코어도 합치지 않는다.
- 이 측정은 코어 위에서 규칙을 **흉내 낸 것**이다. TS의 `fog.ts`를 직접 돌린 값이 아니다. TS와의 일치는 4장의 대조 자료가 건다.
- 환경: 이 작업 환경에는 C 링커(`cc`)가 없어 `cargo`로 코어를 빌드하지 못했다(`sha2`가 끌어오는 `cpufeatures`의 빌드 스크립트에서 멈춘다). 측정은 `rustc`로 직접, `sha2` 자리에 빈 대역을 넣고 musl 타깃에 `rust-lld`로 빌드했다. 그래서 **해시 값은 재지 않았고 `cargo test`도 돌리지 않았다**(기준 커밋의 테스트가 통과하는지는 이 보고의 근거가 아니다).

**하지 않은 것**: TS 쪽 실행(이 worktree에 `node_modules`가 없다) · #47 단계 C의 코드 확인(이 worktree에 없다. 2장의 해당 행은 계획 문서에서 끌어낸 것이다) · 성능 측정 · L > 0 경로의 TS 테스트(`fog.e2e`, `leaks`, `delay`)가 #49에서 어떻게 바뀌는지의 전수 조사.
