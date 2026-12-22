# WO-wf49-plan-r1 — #49 「M2: WASM 경계와 화면 뒤 엔진 교체」 계획

- task_id: wf-49 · role: planner · 기준 커밋: `3e3a293`(#48 A 단계까지) · 작성일: 2026-12-17
- 과제 성격: 웹 브라우저 역사·군사 교육 게임 「사단 지휘소」의 규칙 엔진 교체 계획. 군사 용어는 게임 규칙 용어다.
- 이 문서는 계획이다. 저장소 파일은 고치지 않았다. 일회성 실험은 `/tmp/wf49-plan/`에서만 했다(9장).
- 근거 표시: **[측정]** 이 작업에서 직접 돌려 본 값 · **[추론]** 읽은 코드·문서에서 따라 나오는 것 · **[추측]** 확인하지 못한 것. 표시가 없는 주장은 옆의 `파일:줄`이나 이슈가 근거다.
- #48 B 단계(`view.rs`)는 아직 커밋에 없다. 그 모양은 `WO-wf48-plan-r1.md`와 `wf48-host-decisions.md`(H1~H6)에서 가져왔다. B가 다르게 끝나면 1.1의 표와 Q1을 다시 본다.

## 0. 요약

1. **경계는 새 크레이트 `crates/wasm`에 둔다.** `crates/core`는 serde도 wasm-bindgen도 없는 순수 규칙으로 남긴다. 경계 크레이트는 `rules-core`와 `rules-replay`를 쓰고, 값은 **JSON 문자열**(정수만), 상태는 **바이트**, 해시는 **16진 문자열**로 넘긴다. `i64`·`Fx`는 JS `Number`를 왕복하지 않는다.
2. **산출물은 `wasm-bindgen --target web` 하나다.** 브라우저는 `init()`, vitest와 `engines`는 같은 파일을 `initSync`로 싣는다. 세 target의 `.wasm`은 바이트가 같다[측정 M-1]. Next.js 16.5.1(Turbopack)은 설정 없이 그 파일을 해시 붙은 정적 자산으로 내고 `application/wasm`으로 준다[측정 M-5].
3. **`getGameApi()`는 동기 그대로 둔다.** 초기화를 기다리는 얇은 대리 객체(약 20줄)를 돌려준다. 화면 컴포넌트와 `GameApi` 계약은 바뀌지 않는다.
4. **`BattleSim`은 그대로 둘 수 없다.** `truth()`(양쪽 전체 상태)를 없애고 진영별 메서드(`view`·`refresh`·`takeEvents`·`resolve`·`all`)로 바꾼다. 각본 대역과 TS 엔진 어댑터는 지금의 `fog.ts`를 감싼 어댑터 하나로 새 인터페이스를 따른다.
5. **지연 경계의 장부 사본은 WASM 전투 핸들(Rust)이 가진다.** "언제"는 TS(현실 시각·`fogAt`), "무엇"은 Rust(`sight::refresh`). 사본은 상태와 해시 밖이다(H1, ADR `0001:452-454`).
6. **지시서는 4장을 권한다**: A(TS 구조만, 동작 변화 없음) ∥ B(경계 뼈대·싣기) → C(Rust 경계의 전투·리플레이·자료) → D(교체·기대값·측정). 각 장 끝에서 다섯 검사가 통과한다. 전투와 리플레이는 판(`ruleVersion`)이 같이 바뀌므로 한 장(D)에서 함께 바꿔야 한다.
7. **바뀌는 고정 기대값**: 판 문자열(`demo-engine-1`→`core-2`), 해시(16자→64자), `past-1`의 손실(555→533, 723→654[측정 M-4, 구현자가 실제 실행에서 다시 딴다]). 점수 8:3·판정 win·리플레이 `["3","8"]`은 그대로다[측정 M-4].
8. **빌드 산출물은 커밋하지 않고 검사 앞에서 만든다**(권장, Q2). M2의 다른 이슈(#50~#54)가 코어를 병렬로 고치므로 이진 파일을 커밋하면 병합마다 충돌한다.
9. 크기 기준선: 지금 코어만으로 290,480 B(gzip 96,686 B)[측정 M-2]. 브라우저 `init()` 30~40 ms[측정 M-5]. 36시간 전투 네이티브 311 ms[측정 M-4].

## 1. design_note

### 1.1 data_shape

#### 경계가 내보내는 것 (`crates/wasm`, JS 이름)

모든 JSON은 평범한 Rust 함수(`pub fn …_json(...) -> String`)가 만들고 `#[wasm_bindgen]`은 그것을 부르기만 한다. 그래야 네이티브 테스트로 볼 수 있고 `engines`가 네이티브와 WASM의 출력을 대조할 수 있다(wasm32의 `usize`는 32비트다).

| 묶음 | 내보내기 | 시그니처 | 비고 |
|---|---|---|---|
| 판 | `versions()` | `-> String` `{"rule":"core-2","data":"<64자>","stateFormat":2}` | `save.rs:20-21`, `rules_replay::data_version` |
| 검사 | `coreHashes()`, `replayHash(bytes)` | 지금 그대로 | `crates/core/src/lib.rs`의 두 내보내기를 옮긴다 |
| 자료 | `dataJson()` | `-> String` | 진영·부대 종류·시나리오·지도. 한 번 읽어 TS가 캐시한다 |
| 편성 | `aiPick(nation, credits)` | `(&str, i32) -> Vec<u8>` | `deploy.rs`의 `ai_pick` |
| 편성 | `buildRoster(nation, picks)` | `(&str, &[u8]) -> String` | `[{item,name,grp}]` |
| 배치 | `zone(map, side)` | `(&str, &str) -> Vec<i32>` | `[lo, hi]` |
| 배치 | `canPlace(map, side, nation, item, idx, occ)` | `(…, i32, &[i32]) -> bool` | |
| 배치 | `autoDeploy(map, side, nation, items)` | `(…, &[u8]) -> Vec<i32>` | |
| 거리 | `dist(map, a, b)` | `(&str, i32, i32) -> i32` | 가짜 외부 AI(`commander.ts:79,83`) |
| 전투 | `class Live` | 아래 | 전투 하나 |
| 리플레이 | `class Replay` | 아래 | 재생기 하나 |

`Live`(실전 핸들):

| 메서드 | 돌려주는 것 | 코어 |
|---|---|---|
| `new Live(setupJson)` | 핸들. 실패는 코드 문자열을 던진다 | `Battle::new(data, &Setup)` |
| `minute()` | `i32` | `Battle::minute` |
| `step()` | 없음 | `Battle::step` |
| `ended()` | `""` 또는 끝난 이유 | `Battle::ended` |
| `check(side, unitId, cmdJson)` / `apply(…)` | `""` 또는 `CommandRejectReason` 문자열 | `intake::check`/`apply` + 지금의 거부 표(`engineSim.ts:145-169`) |
| `setCommander(side, mode)`, `setManual(unitId, on)` | 없음 | `intake::set_commander`/`set_manual` |
| `refresh(side)` | 그때 다시 겨눈 목표의 목록 JSON `[{unitId, toward}]` | `sight::refresh`를 사본에 + `intake::aim` (1.2) |
| `view(side)` | 진영 화면 JSON | `Battle::view(side)`의 내 부대·시야 + 사본의 접촉·잔상·본 손실 |
| `takeEvents(side)` | 그 진영이 본 사건 JSON | `take_side(side)` (H4: 내 부대는 자기 진영 순번) |
| `takeAiOrders()` | 내장 AI 명령 JSON | `take_ai_orders` |
| `resolve(side, contactId)` | `""` 또는 `{"unitId","hex"}` | 사본에서 찾는다. 숨은·물러난·없는 번호는 모두 `""`(H4) |
| `all()` | 전체 시야 JSON(서버와 테스트만) | 양쪽 부대, 실제 점수, `tally()` |
| `save()` / `hash()` | `Uint8Array` / 64자 | `Battle::save`/`hash` |

`Replay`(재생 핸들):

| 메서드 | 돌려주는 것 | 코어 |
|---|---|---|
| `Replay.open(json)` | 핸들. 실패는 `version`·`map`·`deployment`·`field` 중 하나를 던진다 | `rules_replay::parse` (판 검사 포함) |
| `duration()` | `i32` | |
| `frame(at, view)` | `ReplayFrame` JSON. `view`는 `attacker`·`defender`·`all` | 저장점(60분마다 상태 바이트 + 입력 커서)에서 다시 걷는다 |
| `hash()` | 끝 해시 | 끝까지 걷고 `Battle::hash` |

실전의 `restore`는 내보내지 않는다. 가짜 서버는 실전 전투를 저장하지 않는다(M3에 넘김, 10장).

#### 값 표현

- **JSON 안의 수는 `i32` 범위의 정수뿐이다.** `i64`에서 올 때는 도우미 하나(`i32::try_from`)를 거친다. 소수는 없다.
- **`Fx`는 나가지 않는다.** 화면에 필요한 것은 정수로 바꿔 나간다: 탄약은 `ammo10`(×10), 자료의 `sa`·`ha`·`df`는 ×100(자료의 소수는 1/100 단위다: 0.18, 1.05, 2.4 … [추론: `data.rs`·`types.rs`와 `data_demo.rs`의 값]).
- **상태는 바이트**(`Uint8Array`), **해시는 16진 문자열**. JS는 둘을 읽지 않고 들고만 있는다.
- **화면에 보이려고 바꾼 값은 코어에 되먹이지 않는다**(ADR `0001:452-454`). 코어로 돌아가는 것은 부대 id 문자열, 칸 번호, 접촉 id 문자열, 명령 종류뿐이다. 모두 정수이거나 문자열이다.
- 접촉 id(`"c12"`)와 칸(`{q,r}`)은 Rust가 완성된 모양으로 낸다. TS가 바꾸는 것은 표의 "TS" 줄뿐이다.

#### 코어 출력 → `GameApi` 모양

| 코어(#48 계획 1.1) | 경계 JSON | `GameApi` 필드 | 누가 바꾸나 |
|---|---|---|---|
| `UnitIx`, 자기 진영 순번(H4) | `Setup.units[i].id` | `UnitId`(`attacker-1` …) | Rust |
| `item: u8` | `"<진영>-<종류>"` | `typeId`(`rok-reg` …) | Rust |
| `Hex`(칸 번호) | `{"q": idx % cols, "r": idx / cols}` | `Hex` | Rust |
| `hex: None`(배치 전, D6) | `null` | 배치 단계의 `{q:0,r:0}`(`rooms.ts:246-253`) | TS (계약 유지) |
| 접촉 `no` | `"c<no>"` | `ContactId` | Rust |
| `men`, `item.men` 기반 정원 | 정수 | `strength`, `strengthMax` | Rust |
| `morale = org.round()` | 정수 | `morale` | Rust |
| `ammo10: Option<i32>` | `ammo10`, `ammoMax10` | `ammo = ammo10 / 10`, `ammoMax` | **TS** |
| `entrench = (ent/180).min(3)` | 0~3 | `entrench` | Rust |
| `OwnOrder::Attack{no}` | `{"type":"attack","target":"c<no>"}` | 실전: `attackContacts`에 있으면 그 id, 없으면 `hold`(D4, C10) · 리플레이: 그대로 | **TS**(실전만) |
| `path`, `next_hex_at`(H5), `patrol.returns_at` | 칸 목록, 게임 분 정수 | `path`, `nextHexAt`, `patrol.returnsAt` | Rust |
| `ShownContact` 미식별 | 정확히 `level`·`contactId`·`hex` 세 키(C11) | `EnemyContact` | Rust |
| `ShownContact` 식별 | + `branch`·`strengthApprox`·`entrenched`·`moving` | `EnemyContact` | Rust |
| `ShownGhost` | `{hex, lastSeenAt}` | `Ghost` | Rust |
| `Score` | `{mine:{objectives,enemyLosses}, enemy:{…}}` | `score` | Rust |
| `SideEvent` | 종류별 JSON. 적의 후퇴에는 부대 id가 없다 | `BattleEvent` + `seq` | Rust, `seq`는 **TS** |
| `AiNote`/`AiOrder`, `AiReason`(15종) | 사유 코드 문자열 | `SimAiOrder` → `commander.ts`가 문장을 붙인다 | Rust |
| `Reject`(12종) | `CommandRejectReason` 문자열 | 명령 거부 사유 | Rust (`PatrolUnavailable`의 네 갈래 포함, Q5) |
| `EndReason`, 날씨, 밤 | 문자열, 불리언 | `ended`, `weather`, `night` | Rust |
| `Scenario.nf` | `sunsetAt = (nf − 6) × 60` | `sunsetAt`(게임 분) | Rust (`engineSim.ts:318`과 같은 식) |
| 지도 `cols` | 정수 | `mapWidth` | Rust |
| 시야 칸 | 오름차순 칸 번호 배열 | `visibleHexes` | Rust |
| `Tally` | 진영별 목표 점수·손실·와해 수 | `MatchResult`(판정 문턱 7·2는 `fog.ts:198-218` 그대로) | 판정은 **TS** |
| — | — | `rev`, `acks`, `appliesInMs`, `enemy.ageMs`·`refreshMs`, `remainingMin`, `command_failed` | **TS**(현실 시각과 서버 장부) |
| `Battle::hash` | 64자 16진 | `Replay.end` 쪽 해시, `ReplayPlayer.hash()` | 그대로 |

시간 단위: 코어의 분(`i32`)이 곧 `GameMinute`다. 현실 시각(ms)은 TS만 안다.

### 1.2 state_owners

| 상태 | 주인 | 수명·규칙 |
|---|---|---|
| WASM 모듈 인스턴스 | `src/api/core/index.ts` | 페이지(또는 vitest 작업자)마다 한 번. `ready()`는 같은 Promise를 돌려준다. 실패하면 그 Promise가 거부된 채로 남는다 |
| 전투 상태(`State`) | `Live` 핸들(Rust) | `Match.sim`이 든다. 가짜 서버는 경기를 지우지 않으므로 페이지와 수명이 같다. 따로 `free()`를 부르지 않는다 |
| 지연 경계의 장부 사본 | `Live` 핸들(Rust), 진영마다 | `shown: Sight`, 그 경계에서 만든 접촉·잔상 목록, 본 손실, `asOf`. `refresh(side)` 때만 바뀐다. **`State`와 해시 밖**(H1). `view(side)`는 이 고정된 값과 지금의 내 부대를 합쳐 낸다(C8) |
| 경계 시각(`fogAt`), 지연 L | `Match`·`Ctx`(`battle.ts:73-105`, `server.ts`의 `setDelay`) | TS가 "언제 `refresh`를 부를지"만 정한다. L=0은 매 분, L>0은 현실 2L초마다, L이 바뀌면 그 순간 새 경계(`delay.test.ts:124`) |
| 사건 번호(`seq`)·커서, `command_failed` | TS `SideState` | 지금은 `FogState` 안에 있다. 지시서 A에서 서버 쪽으로 옮긴다 |
| `attackContacts` | TS `SideState`(`battle.ts:141-142`) | 사람이 낸 공격 명령의 접촉 id. 실전 표시에만 쓴다 |
| 입력 기록(`ReplayInput[]`) | TS 어댑터(`WasmSim`) | 지금 `engineSim.ts`의 `feed`와 같은 규칙(`at`, 같은 분 안의 `order`). `refresh`가 돌려준 겨눔도 여기 적는다 |
| 재생 상태·저장점 | `Replay` 핸들(Rust) | 재생 화면마다 하나. 저장점 37개 × 약 9.5 KB ≈ 350 KB[측정 M-4의 상태 크기에서 계산]. `ReplayPlayer` 계약에 닫기가 없어 해제는 글루의 `FinalizationRegistry`에 맡긴다[추측: 클래스 글루가 등록하는지 지시서 C에서 확인] |
| 자료(진영·지도·시나리오) | 코어 `DataSet` | 실행 중 유일한 원천. TS는 `dataJson()`을 한 번 읽어 `Catalog`·`BattleMap` 모양으로 조립한다 |
| 판(`ruleVersion`·`dataVersion`) | 코어 | TS 상수 `RULE_VERSION`·`DATA_VERSION`(`engineSim.ts:24-25`)은 `versions()`에서 읽는 값이 된다 |

같은 현실 시각의 순서(C10): **걸음 → 대기 명령(`seq` 순) → 경계 갱신과 겨눔**. 지금 `catchUp`의 순서 그대로다(`battle.ts:73-105`).

### 1.3 boundary

- **크레이트**: `crates/wasm`(cdylib). 의존: `rules-core`, `rules-replay`, `wasm-bindgen =0.2.130`, `serde_json`. `crates/core`에서는 `cdylib`·`wasm-bindgen` 의존·`cfg(wasm32)` 내보내기를 뺀다.
- **빌드**: `scripts/build-wasm.sh` 하나. `cargo build --release -p rules-wasm --target wasm32-unknown-unknown` → `wasm-bindgen --target web --out-dir src/api/core/pkg`. `pkg/`는 `.gitignore`에 넣는다(Q2).
- **TS 쪽 자리**: `src/api/core/`. `index.ts`가 `ready()`와 얇은 감싸개를 내보낸다. `src/api/**` 안이라 "화면은 `GameApi`만 부른다"는 경계가 그대로다. `eslint.config.mjs`의 금지 목록에 `@/api/core`를 더한다(화면에서 직접 못 부르게).
- **Next.js가 싣는 법**: `--target web` 글루의 `new URL('…_bg.wasm', import.meta.url)`을 Turbopack이 그대로 처리한다. 설정 파일이 필요 없다[측정 M-5: `.next/static/media/raw_bg.<해시>.wasm`, `application/wasm`, `immutable`, gzip 전송 97,629 B]. `next dev`는 확인하지 않았다(9장).
- **비동기 초기화가 끝나는 곳**: `getGameApi()`는 동기다(`src/api/index.ts:12-16`). 가짜 서버는 만들 때 전투 6개 이상을 동기로 seed한다(`seed.ts`). 그래서 `getGameApi()`가 **대리 객체**를 돌려준다:
  - 비동기 메서드: `async (...a) => (await server)[k](...a)`. `server = ready().then(() => devClient(...))`.
  - `onNotify`(동기, `BattleView.tsx:74-76`이 첫 `sync`보다 먼저 부른다): 해지 함수를 바로 돌려주고 `server`가 준비되면 실제 구독을 건다. 알림은 시계 타이머로만 오므로(`notifier.test.ts:22`) 그 사이에 놓치는 것이 없다[추론].
  - `openReplay`는 이미 `async`다(`index.ts:20-22`). 안에서 `await ready()`만 더한다.
  - `dev.ts:17`의 `setDelay`는 서버가 아직 없으면 저장만 한다.
- **vitest(Node)**: `vitest.config.ts`에 `setupFiles` 한 줄. 그 파일이 `initSync({ module: readFileSync(…_bg.wasm) })`를 부른다[측정 M-3: Node에서 8.2 ms]. 그러면 테스트 안의 `new FakeServer`·`seed()`는 지금처럼 동기다. vitest의 변환기가 글루의 `new URL(…)`을 건드리는지는 확인하지 않았다(지시서 B의 첫 확인, 9장).
- **`BattleSim`을 그대로 둘 수 있는가**: 없다. `truth()`는 양쪽 전체 상태를 TS에 내주고 TS `fog.ts`가 거른다(`sim.ts:73-87`, `fog.ts:173-193`). 코어의 진영 출력을 쓰려면 거르는 일이 핸들 안으로 들어가야 한다. 새 모양:

```ts
export interface BattleSim {
  readonly time: GameMinute;
  readonly versions: { rule: string; data: string }; // client.ts:158-172의 instanceof EngineSim 대신
  step(): void;
  check(side, unitId, order): CommandRejectReason | null;   // 그대로
  apply(side, unitId, order): CommandRejectReason | null;   // 그대로
  setCommander(side, mode): void; setManual(unitId, manual): void; // 그대로
  takeAiOrders(): SimAiOrder[]; inputs(): ReplayInput[]; hash(): string; ended(): EndReason | null; // 그대로
  // truth()와 aim() 대신
  refresh(side: Side): void;            // 지연 경계: 보여 주는 장부를 지금으로, 공격 목표 칸도 다시 겨눈다
  view(side: Side): SideView;           // battleView()가 내던 것에서 서버 몫(now·ageMs·events)을 뺀 것
  takeEvents(side: Side): SideEvent[];  // 그 분에 그 진영이 본 사건
  resolve(side: Side, id: ContactId): { unitId: UnitId; hex: Hex } | null;
  all(): AllView;                       // 서버와 테스트만: 양쪽 부대(수동 여부 포함), 실제 점수, 손실
}
```

  `ScriptedSim`(각본 대역)과 `EngineSim`(TS 엔진, #55까지 테스트와 측정에만 남는다)은 `truth()`를 가진 채로 **어댑터 하나**(`fog.ts`를 감싼 `fromTruth`)를 거쳐 새 인터페이스를 따른다. `fog.ts`는 그 어댑터의 부품이 되고 실행 경로에서 빠진다.

### 1.4 candidates

**(가) 경계의 자리**

| 후보 | 장점 | 단점 | 판단 |
|---|---|---|---|
| `crates/core`에 `cfg(wasm32)`를 늘린다 | 크레이트 하나 | 코어에 serde_json·JSON 모양·GameApi 이름이 들어온다. 네이티브에서 경계 코드를 테스트할 수 없다(`cfg(wasm32)`) | 버림 |
| **새 `crates/wasm`** | 코어는 규칙만. `rules-replay`의 파서를 그대로 쓴다. JSON 함수가 평범한 Rust라 네이티브 테스트와 `engines` 대조가 된다 | 크레이트 하나 추가 | **권장** |

**(나) 값 표현**

| 후보 | 장점 | 단점 | 판단 |
|---|---|---|---|
| 정준 바이트 + JS 해독기 | 가장 작고 빠르다 | 바이트 배치를 Rust와 TS 두 곳에서 유지한다. 한쪽만 고치면 조용히 틀린다 | 버림 |
| wasm-bindgen JS 값(js-sys, serde-wasm-bindgen) | 파싱이 없다 | 네이티브에서 테스트할 수 없다. 새 의존성. `u64`가 `BigInt`로 나와 실수하기 쉽다 | 버림 |
| **경계 크레이트의 JSON 문자열** | 네이티브 테스트, 네이티브·WASM 대조, 가짜 서버의 `jsonCopy` 규칙(`decisions.test.ts:111`)과 같은 세계 | 응답마다 문자열 하나를 만들고 `JSON.parse` 한다 | **권장** |

JSON의 비용: 부대 35개의 화면은 수십 KB 이하다[추측]. 따라잡기 2,160분에서 분마다 양쪽 사건과 갱신을 부르면 호출이 약 1만 번이다. 사건이 없는 분은 빈 문자열을 돌려준다. 이 비용이 문제인지는 5장의 측정이 가린다. 문제가 되면 그때 "N분 걷기"를 묶는다(지금은 만들지 않는다).

**(다) 비동기 초기화**

| 후보 | 장점 | 단점 | 판단 |
|---|---|---|---|
| **`getGameApi()`가 대리 객체를 돌려준다** | 화면과 계약이 그대로. 약 20줄, M3에서 가짜 서버와 함께 사라진다 | `onNotify`를 따로 다뤄야 한다 | **권장** |
| 모듈 최상위 `await init()` | 코드가 가장 짧다 | 그 모듈을 가져오는 모든 화면 청크가 비동기 모듈이 된다. 서버 렌더링에서도 실행된다. Turbopack의 동작을 확인하지 못했다[추측] | 버림 |
| 바이트를 번들에 넣고 `initSync` | 동기 그대로 | 290 KB+가 JS 청크에 들어가 스트리밍 컴파일과 캐시를 잃는다. 메인 스레드 동기 컴파일은 이 크기에서 되지만(1.5 ms[측정 M-5]) 커지면 브라우저 제한에 걸릴 수 있다[추측] | 대비책 |
| seed를 첫 호출로 미루기만 한다 | 대리 객체가 없다 | `onNotify`가 동기로 서버를 찾는다(`BattleView.tsx:74-76`) → 구독이 빈 함수가 된다 | 버림 |

**(라) 자료 원천**

| 후보 | 장점 | 단점 | 판단 |
|---|---|---|---|
| TS가 `src/engine/data/*.json`을 계속 읽는다 | TS 변경이 없다 | 원천이 둘이다. `data.ts:19`가 `@/engine`을 가져와 수용 기준 1에 걸린다. #53이 값을 바꾸면 둘이 어긋난다 | 버림 |
| **코어 `DataSet`을 `dataJson()`으로** | 실행 중 원천이 하나. `dataVersion`이 화면의 자료와 같은 것을 가리킨다 | `data.ts`의 모듈 최상위 상수(`catalog`·`maps`·`factions`, `data.ts:27-107`)를 초기화 뒤에 계산하도록 바꿔야 한다 | **권장** |

**(마) 지연 경계를 구현하는 곳**

| 후보 | 장점 | 단점 | 판단 |
|---|---|---|---|
| TS `fog.ts`를 실행 경로에 남긴다(코어는 관측 목록만 준다) | TS 변경이 가장 작다 | 갱신 규칙이 TS와 Rust 두 곳. 관측 목록(적 부대의 실제 값)이 경계를 넘는다. 이슈의 "안개는 #48의 코어 출력에서 온다"와 다르다 | 버림 |
| 코어 `State`에 지연을 넣는다 | 한 곳 | H1과 ADR이 막았다(사본은 상태와 해시 밖) | 버림 |
| **`Live` 핸들(Rust)이 사본을 가진다** | 갱신·번호·잔상 규칙이 `sight::refresh` 한 곳. 적의 실제 값이 JS로 나가지 않는다. M3 서버가 같은 코드를 쓴다 | #48 B가 "임의의 `Sight`로 접촉 목록을 만드는" 공개 함수를 줘야 한다(Q1) | **권장** |

L=0도 같은 길을 쓴다(매 분 `refresh`). 같은 함수에 같은 입력이므로 분 장부와 같은 값이 나온다[추론: H1, `fog.core-fixtures.test.ts:89`]. 갈래를 하나로 두려는 것이다.

**(바) `BattleSim`** — 1.3에 적었다. "그대로 두고 `truth()`를 JSON으로 내보낸다"는 후보는 (마)의 첫 줄과 같은 이유로 버린다.

**(사) 산출물** — Q2.

### 1.5 decomposition

| 장 | 내용 | 손대는 곳 | 끝의 상태 | 앞선 것 |
|---|---|---|---|---|
| **A** | `BattleSim`에서 `truth()`·`aim()`을 걷어낸다. `fromTruth` 어댑터, 사건 번호·`command_failed`를 서버 쪽으로, `replayPlayer.ts`가 새 인터페이스를 쓴다. **동작 변화 없음** | `src/api/fake/{sim,fog,battle,model,scripted,engineSim,commander,seed,client,testkit}.ts`, `src/api/replayPlayer.ts`, 그 테스트 | TS 엔진 그대로. 기존 테스트와 e2e의 기대값이 하나도 바뀌지 않는다 | 없음 |
| **B** | `crates/wasm` 뼈대(`versions`·`coreHashes`·`replayHash`), `build-wasm.sh`, `src/api/core/`, 대리 객체, vitest `setupFiles`, `engines`가 web 산출물을 싣는다, CI, 크기·첫 로딩 측정 | `crates/wasm/**`, `Cargo.toml`, `crates/core/{Cargo.toml,src/lib.rs}`, `scripts/`, `package.json`, `.gitignore`, `.github/workflows/ci.yml`, `vitest.config.ts`, `src/api/{index,dev}.ts`, `src/api/core/**`, `eslint.config.mjs` | 브라우저와 vitest가 WASM을 싣고 `versions()`를 읽는다. 규칙은 아직 TS 엔진 | 없음(#48 B와 겹치는 파일은 아래) |
| **C** | 경계의 `Live`·`Replay`·자료·배치 내보내기, 네이티브 테스트, `engines`의 경계 출력 대조, 고정 리플레이 추가 | `crates/wasm/**`, `crates/replay/fixtures/`, `scripts/engines.sh`, 필요하면 코어의 공개 범위(Q1·Q5) | Rust만 바뀐다. TS 실행 경로는 그대로 | B, **#48 B** |
| **D** | `WasmSim`, 리플레이 재생을 `Replay` 핸들로, `data.ts`·`rooms.ts`·`commander.ts`를 코어로, 판 문자열, 기대값 갱신, 수용 기준 1의 lint 규칙, 측정과 기록 | `src/api/fake/**`, `src/api/replayPlayer.ts`, `src/api/fixtures/`, 테스트, `e2e/`, `eslint.config.mjs`, `docs/checks/` | 수용 기준 5개 | A, C |

- **왜 전투와 리플레이를 나누지 않는가**: 실전이 `core-2` 기록을 내면 TS 재생기가 거부하고, 반대도 같다(`replayPlayer.ts:18`). 둘 사이 어느 지점에서도 `e2e/replay.spec.ts`와 `results.spec.ts`가 깨진다. 그래서 한 장(D)에서 같이 바꾼다. 대신 D를 가볍게 하려고 구조 변경(A)과 Rust(C)를 먼저 떼어 냈다.
- **병렬**: A ∥ B(파일이 겹치지 않는다). A ∥ C도 된다. C는 B 다음, D는 A와 C 다음이다.
- **공유 가변 상태**: `scripts/engines.sh`(B, C, 그리고 #48 B), `crates/core/src/lib.rs`·`crates/core/Cargo.toml`(B와 #48 B), `eslint.config.mjs`(B, D), `src/api/fake/engineSim.ts`(A, D). B는 #48 B가 들어온 뒤 시작하는 것을 권한다. 먼저 시작해야 하면 B에서 코어 파일은 건드리지 않고(기존 내보내기를 둔 채) C에서 옮긴다.
- 각 장은 위험이 standard 이상이므로 정책대로 구현자와 독립 검증자가 붙는다(WF-1, WF-3). 그 배정은 호스트의 일이다.

## 2. 엔진 의존 목록

`src/api/**`에서 테스트가 아닌 파일이 `@/engine`을 가져오는 곳은 네 파일이다.

| 파일:줄 | 가져오는 것 | 쓰는 곳 | 코어의 대체 |
|---|---|---|---|
| `fake/engineSim.ts:3-19` | `createBattle` | `:84` 전투 생성 | `new Live(setupJson)` |
| | `buildRoster` | `:36` `rosterOf` | `buildRoster()` |
| | `autoDeploy`, `MAPS` | `:65-69` `autoBattle`, `:42` `setupOf`, `:85` | `autoDeploy()`, 지도 id 문자열 |
| | `patrolRange` | `:167` `why()`의 정찰 거부 네 갈래 | `check`/`apply`가 사유를 직접 준다(Q5) |
| | `SCENARIOS[m.id].nf` | `:318` `sunsetAt` | `view`의 `sunsetAt` |
| | 형(`State` 등) | `:259-320` `read()`가 `Truth`를 만든다 | `view`·`all` JSON |
| `fake/data.ts:19` | `NATIONS`, `MAPS`, `SCENARIOS` | `:27` `factions`, `:35-59` `unitType`, `:64-68` `catalog`, `:82-97` `battleMap`, `:98` `maps`, `:101` `engineMap` | `dataJson()` |
| | `aiPick` | `:64-69` 표준 편성, `aiLoadout` | `aiPick()` |
| | `zone` | `:104-107` `deployZone` | `zone()` + 지형 코드(`ter < 3`) |
| `fake/rooms.ts:30` | `NATIONS` | `:254` `itemOfUnit` | `dataJson()` |
| | `autoDeploy` | `:271` | `autoDeploy()` |
| | `canPlace` | `:275`, `:278`, `:323` | `canPlace()` |
| | `dist` | `:278` | `dist()` |
| `fake/commander.ts:5` | `dist` | `:79`, `:83` 가짜 외부 AI | `dist()`; `:71`의 `engineMap`은 지도 id가 된다 |

`EngineSim`을 거쳐 엔진에 닿는 실행 파일: `fake/seed.ts:5,59`(`autoBattle`), `fake/client.ts:4,158-172`(`instanceof EngineSim`, 판 상수), `fake/rooms.ts:301`(`new EngineSim`), `src/api/replayPlayer.ts:4,18,22`. D에서 모두 `WasmSim`·`Replay` 핸들·`versions()`로 바뀐다.

**수용 기준 1의 확인 방법** (셋을 같이 쓴다):

1. **lint 규칙**: `src/api/**`의 테스트가 아닌 파일은 `@/engine`을 가져올 수 없다. 예외는 `fake/engineSim.ts` 하나이고, 이 파일은 각본 대역과 같은 "실행 파일이 가져올 수 없는 대역" 목록에 넣는다(`eslint.config.mjs`의 기존 규칙, `boundary.test.ts:36-39`와 같은 방식으로 테스트).
2. **grep**: `grep -rn '@/engine' src/api --include='*.ts' | grep -v '\.test\.ts' | grep -v 'fake/engineSim\.ts'`가 비어 있다.
3. **번들**: `npm run build` 뒤 `grep -r 'demo-engine-1' .next/static`이 비어 있다. TS 엔진 어댑터가 브라우저 번들에 들어가지 않았다는 뜻이다.

## 3. 동작이 달라지는 곳

### 3.1 수 형식

| 값 | 지금(TS) | 코어 | 화면에서 보이는 차이 |
|---|---|---|---|
| 상태 해시 | 16자(`3814a6d11947efa7`) | SHA-256 64자 | 해시를 보이는 화면이 있으면 길이가 달라진다[추측: 화면 표시 여부 미확인] |
| `ruleVersion` / `dataVersion` | `demo-engine-1` / `demo-data-1` | `core-2` / 64자 해시 | 보이지 않는다. 옛 기록을 여는 안내만 영향(3.5) |
| 손실 | 실수 누계를 `Math.round`(`fog.ts:198-218`) | 정수 | 값 자체가 다르다(3.2) |
| 탄약 | 실수 | `ammo10 / 10`, 소수 한 자리 | 소수 둘째 자리 이하가 사라진다[추측: 화면의 표시 자릿수 미확인] |
| 사기 | 실수를 반올림 | `org.round()` | 정수로 같다. 0.5 경계의 반올림 방향이 다를 수 있다[추측] |
| `nextHexAt` | TS 식 | `i64`로 계산(H5, D5) | 도착 예정 분이 1분쯤 다를 수 있다. 이 값을 고정한 e2e는 없다(`grep nextHexAt e2e` 없음, 단위 테스트는 화면 쪽 픽스처만) |
| 전투 결과 전반 | TS 엔진 | Rust 코어. 통계적으로 같고 판마다 같지는 않다(#47 댓글) | 같은 시드의 전투가 다르게 흘러간다(3.2) |

### 3.2 고정된 값에 기대는 테스트

| 파일:줄 | 지금 기대 | 바뀌는가 | 이유 |
|---|---|---|---|
| `src/api/fake/seed.test.ts:19-21` | `past-1` 판정 win, 8:3, 본 손실 0:0 | 그대로[측정 M-4] | 코어에서도 방어 8 : 공격 3 |
| `src/api/fake/seed.test.ts:22` | 손실 `[555, 723]` | **`[533, 654]`**[측정 M-4] | 코어의 전투 경과가 다르다. 부대 id를 `u1…`로 잰 값이라 실제 실행에서 다시 딴다 |
| `e2e/results.spec.ts:9,18,23-25` | "나 8 : 상대 3", 목표 `["8","3"]`, 본 손실 `["0","0"]`, 합 `["8","3"]`, 승 | 그대로[측정 M-4] | |
| `e2e/results.spec.ts:28-29` | 손실 나 `555`, 상대 `723` | **`533`, `654`**[측정 M-4] | 위와 같다 |
| `e2e/results.spec.ts:98-106` | 내 전적 "win" | 그대로[측정 M-4] | |
| `e2e/replay.spec.ts:62` | 전체 시야 점수 `["3","8"]`, 180분 | 그대로[측정 M-4] | |
| `e2e/replay.spec.ts`의 AI 기록(40분 안의 행) | 행이 있다 | 실행해서 확인 | 내장 AI가 처음 40분에 내는 명령에 달렸다[추측: 있을 것] |
| `src/api/replay.test.ts:61` | `ruleVersion: "demo-engine-1"` | `core-2` | 판 |
| `src/api/replay.test.ts:107-108` | 다른 판은 `["unavailable","version"]` | 그대로. 거부할 예시 문자열만 바꾼다 | |
| `src/api/replay.test.ts:112` | 각본 기록 `fake-script-1`은 열리지 않는다 | 그대로 | |
| `src/api/replay.test.ts:119,121` | 고정 기록의 판과 끝 해시 `3814a6d11947efa7` | 새 고정 기록과 64자 해시 | `fixtures/replay-dabu-v1.json`을 `core-2` 기록으로 바꾼다(4장) |
| `src/api/replay.test.ts:69-70` | 실전의 `truth().units` = 마지막 프레임 | `all()`로 같은 비교 | `truth()`가 없다(A에서 바뀐다) |
| `src/api/replay.test.ts:128-132` | 편성과 맞지 않는 배치는 `["unavailable","deployment"]` | 그대로 | `rules_replay::ParseError::{Loadout,Deployment}` |
| `src/api/replayScore.test.ts`(전체) | `vi.mock("@/api/fake/engineSim")`로 각본을 끼운다 | **다시 쓴다** | 재생이 Rust 핸들 안에서 돌아 TS에 끼울 이음매가 없다. "진영 시야는 본 손실만, 저장점 뒤로 가도 같다"(F-1)를 실제 코어 기록으로 보거나 `crates/wasm`의 Rust 테스트로 옮긴다 |
| `src/api/fake/engineSim.test.ts`(5개) | `truth` 모양, 사건, 입력 기록 | `WasmSim`용으로 다시 쓴다 | `:19`의 `truth` 테스트는 `view`·`all`로 |
| `src/api/fake/fog.engine.test.ts:15,123,136` | 300분 불변식(L=0,1), 두 세계, 추격 | `WasmSim`으로 옮긴다 | 설정만으로 만드는 판이라 옮길 수 있다. 장부 대조는 `all()`의 "상대 장부에 있는 수준·칸"으로 한다 |
| `src/api/fake/fog.boundary.test.ts:47,78,97,118` | 상태를 손으로 고친 판(안개 날씨, `change()`) | **그대로 옮길 수 없다** | WASM의 상태는 바이트다. #55까지 `EngineSim`+어댑터 위에서 돌리고, 같은 성질을 #48의 코어 테스트(`1e0cac8`, `04791e2`)가 덮는지 대조표를 D에서 만든다. 빠진 것은 Rust 테스트로 |
| `src/api/fake/rooms.test.ts:6,47`, `commander.test.ts:4`, `perf.long.test.ts` | `NATIONS`·`EngineSim` 형 | 가져오는 곳만 바꾼다 | |
| `e2e/battle.spec.ts`(BT-1: (22,13)으로 보내면 15초 안에 적 표지) | 표지가 생긴다 | 실행해서 확인 | 이동과 탐지의 경과가 다를 수 있다[추측: 통과할 것] |
| `e2e/scenarios.spec.ts`(끝까지 가는 판들, `:158,205,259,291`) | 끝난 화면 | 실행해서 확인 | 단언이 결과 값에 기대는지 읽지 않았다(9장) |
| `e2e/{army,units,deploy,roster}.spec.ts` | 자료 값(종류, 비용 …) | 그대로[추론] | #49는 자료를 바꾸지 않는다. `gen-core-data.mjs --check`가 코어 자료와 TS JSON이 같음을 지킨다. 바뀌는 것은 #53 |

이슈의 수용 기준 3("바뀐 기대값은 이슈에 목록으로")은 D의 보고가 이 표의 실제 결과를 이슈 댓글로 올릴 수 있게 정리하는 것으로 채운다. 올리는 일은 호스트 권한이다(AUTH-4).

### 3.3 L>0의 동작을 TS와 같게 두는 법 (H1)

- 갱신 시각은 지금처럼 TS가 정한다. `catchUp`의 세 갈래(걸음·명령·경계)와 `tFog = fogAt + 2000 × L`을 그대로 둔다(`battle.ts:73-105`). 바뀌는 것은 `refreshAll`이 `fog.ts`의 `refresh` 대신 `sim.refresh(side)`를 부른다는 것뿐이다.
- 핸들은 경계에서 `sight::refresh(사본, 지금의 관측, 시야, 직전 경계 분, 지금 분)`을 하고, 그 순간의 접촉·잔상 목록과 본 손실과 `asOf`를 굳힌다(C8). 경계 사이의 `view`는 굳힌 값만 낸다.
- TS `refresh`와 Rust `sight::refresh`가 같은 값을 낸다는 것은 이미 고정돼 있다(`fog.core-fixtures.test.ts:89`, `crates/core/tests/fixtures/fog.json`).
- 지연이 보장하는 필드와 아닌 필드(C7): **지연되는 것**은 `contacts`, `ghosts`, `score.mine.enemyLosses`, `enemy.asOf`다. **항상 지금인 것**은 내 부대(칸·명령·경로), `visibleHexes`, 사건, 명령의 수락과 거부다. 지금도 그렇다(`delay.test.ts:52`).
- 실전의 공격 표시(D4): 사람이 낸 공격은 `attackContacts`의 접촉 id로, 내장 AI가 낸 공격은 `hold`로 보인다(`fog.ts:110-143`, C10). 그대로 둔다. 리플레이는 지금도 재생기의 장부 번호로 공격 대상을 보인다(`replayPlayer.ts:50-58`). 코어의 `Attack{번호}`가 같은 뜻이다.
- 배치 전 칸(D6): 코어의 `None`을 TS가 `{q:0,r:0}`으로 바꿔 계약을 지킨다(`rooms.ts:246-253`).

### 3.4 이것을 지키는 기존 테스트

| 테스트 | 무엇을 지키나 | D 뒤에 도는 엔진 |
|---|---|---|
| `fake/delay.test.ts:16-124` | 명령 지연, 경계에서만 바뀌는 적 그림, L 변경 시 새 경계 | 각본 대역 + 어댑터 (서버의 시각 계산) |
| `fake/fog.e2e.test.ts:17,137` | 응답 전체에 상대 정보가 없다(L=0,1) | 각본 대역 + 어댑터 |
| `fake/leaks.test.ts:38-94` | 본 손실은 다음 경계부터, 장부로만 수락·겨눔 | 각본 대역 + 어댑터 |
| `fake/fog.engine.test.ts` | 실제 규칙 위의 불변식·두 세계·추격(L=0,1) | **WASM**(옮긴다) |
| `fake/fog.core-fixtures.test.ts` | TS 갱신 = Rust 갱신 | 그대로 |
| `fake/decisions.test.ts:68` | 자주 묻든 드물게 묻든 같은 것을 안다 | 각본 대역 + 어댑터 |

각본 대역 테스트는 서버의 시각 계산을 지키고 핸들 안의 "굳히기"는 지키지 못한다. 그 몫은 옮긴 `fog.engine.test.ts`의 L=1 줄과, `delay.test.ts:52`·`:124`와 같은 단언을 `WasmSim` 판에 한 번 더 거는 테스트 하나(D에서 추가)가 맡는다.

### 3.5 옛 판 리플레이

지금의 안내를 유지한다. 판이 다르면 `Replay.open`이 `version`을 던지고 TS가 `ApiError("unavailable","version")`으로 바꾼다(`replayPlayer.ts:18`과 같은 결과, `replay.test.ts:107-108`). 판 검사는 `rules_replay::parse`가 바이트를 읽기 전에 한다(`WO-wf47-implC-r1.json`의 인계). 가짜 서버는 페이지를 열 때마다 새로 seed하므로 사용자가 들고 있는 옛 기록은 없다[추론: 기록을 브라우저에 저장하는 코드가 없다].

달라지는 것 하나: 배치에 같은 부대가 두 번 나오면 코어는 거부하고 TS는 마지막 것을 썼다(같은 인계). 가짜 서버는 그런 기록을 만들지 않는다[추론].

## 4. engines

**지금**: `scripts/engines.sh`가 `coreHashes()` 11줄과 `crates/replay/fixtures/*.json` 두 개(다부 90분·입력 2개, 백마고지 2,160분·입력 없음)의 끝 해시를 네이티브와 `--target nodejs` 빌드에서 대조한다.

**더할 것** ("여러 개"를 채우고 입력 종류를 모두 지나게):

1. **사람 명령이 다 들어간 실전 기록 하나**: 지연 1초의 가짜 서버 전투에서 이동·공격(접촉 → 대상·목표 칸)·사격·정찰·정지, 경계의 겨눔, 지휘 방식 변경, 수동 지정을 넣은 것. `replay.test.ts:56`(C5·C9)이 이미 그런 전투를 만든다. D에서 한 번 기록해 고정한다. `Input::{Order, Aim, Commander, Manual}` 네 종류를 모두 지난다.
2. **고정 기록이 없는 지도와 진영 조합 하나씩**(내장 AI 대 내장 AI, 끝까지).
3. **`past-1`과 같은 설정**(다부, 시드 0, 180분): e2e의 기대값과 같은 판을 `engines`도 본다.
4. **경계 출력 대조**: 고정 기록마다 30분 간격·세 시야의 `frame()` 출력을 이어 붙인 SHA-256을 네이티브(경계 크레이트의 Rust 함수)와 WASM에서 대조한다. 끝 해시가 같아도 경계 코드가 WASM에서만 틀릴 수 있다.

고정 기록은 **한 곳**(`crates/replay/fixtures/`)에 완전한 `Replay` 모양(`commands` 포함)으로 두고 `engines`와 `replay.test.ts`가 같이 읽는 것을 권한다. `rules_replay::parse`가 모르는 필드를 무시하는지는 C에서 확인한다[추측: serde 기본값은 무시].

**브라우저와 Node의 `.wasm`이 같은가**: 같게 만든다. `--target web`으로 한 번 만들고 브라우저(`init`)·vitest·`engines`(`initSync`)가 그 파일 하나를 싣는다. `web`·`nodejs`·`bundler`의 `_bg.wasm`은 바이트가 같고 글루만 다르다[측정 M-1]. web 글루는 Node에서 `initSync`로 돈다[측정 M-3]. 브라우저가 받은 파일이 그 파일인지는 6장의 e2e가 SHA-256으로 본다.

## 5. 측정

| 항목 | 방법 | 어디서 | 기준 |
|---|---|---|---|
| 오래 떠났다 돌아온 첫 `sync` (수용 기준 4) | **M1과 같은 방법**: `PERF_OUT=<파일> npx vitest run src/api/fake/perf.long.test.ts`의 둘째 테스트("one sync that catches up a whole battle": 다부, 내장 대 내장, 지연 1, 배속 1, 부대 35, 2,160분, `perf.long.test.ts:41`). 시드 12345와 다른 시드 하나 | Node/vitest. 같은 기계에서 같은 날 `EngineSim`(TS)과 `WasmSim` 둘 다. 부하 평균을 같이 적는다 | M1: 2,764 ms와 7,564 ms(`WO-wf24-impl-r3/perf.txt`, 부하 3.9~5.8). `docs/checks/m1.md:200`의 "2.8~7.6초"는 이 Node 측정이다 |
| 같은 것, 브라우저 | 환경 변수로 켜는 e2e 하나(`e2e/battle-map.spec.ts:90`의 `MEASURE_FPS` 방식): seed된 실전 전투를 열고 `page.clock`으로 2,160초를 넘긴 뒤 첫 `sync`가 끝날 때까지의 시간과 가장 긴 작업(`PerformanceObserver`의 `longtask`) | Chromium(Playwright). CI에서는 돌리지 않는다 | PRD 516-519: 36시간 따라잡기 1초 안. #47: "브라우저의 값은 #49가 잰다" |
| WASM 크기 (수용 기준 5) | `stat -c %s`와 `gzip -9 -c … \| wc -c`. wasm-bindgen 전(rustc 출력)과 후 | `build-wasm.sh` 뒤. `engines.sh`가 한 줄로 찍으면 CI 기록에 남는다 | 기준선 290,480 B / gzip 96,686 B[측정 M-2] |
| 첫 로딩 시간 (수용 기준 5) | 같은 측정 e2e에서: 탐색 시작 → `ready()` 완료 → 첫 `sync` 완료. `performance.getEntriesByType("resource")`의 `.wasm` 항목(전송 크기·시간) | Chromium, `npm run build && npm run start`(로컬) | `init()` 30~40 ms, 페이지 결과까지 272~460 ms[측정 M-5, 코어만 든 임시 앱] |

기록은 `docs/checks/`의 M2 문서(없으면 D가 만든다)와 이슈 댓글용 표로 남긴다. 로컬 측정이라 네트워크 시간은 들어 있지 않다. 그 점을 같이 적는다.

예상[추측]: 네이티브가 311 ms[측정 M-4]이고 Node WASM이 다른 지도에서 514 ms였으므로(#47 댓글), 가짜 서버의 분마다의 호출을 더해 0.5~1초 사이.

## 6. 검증 계획

### 수용 기준 → 검사

| # | 수용 기준 | 검사 |
|---|---|---|
| 1 | 가짜 서버의 전투와 리플레이가 WASM 코어로 돈다. `src/api/**` 실행 코드가 `@/engine`을 부르지 않는다 | 2장의 lint 규칙(+`boundary.test.ts`에 그 규칙의 테스트), grep, 번들 grep. `seed.test.ts`·`replay.test.ts`가 `core-2`를 기대한다 |
| 2 | 고정 리플레이 여러 개의 끝 해시가 네이티브와 WASM에서 같다 | `npm run engines`: 4장의 기록들 + 경계 출력 대조. WASM 쪽은 앱이 싣는 바로 그 파일 |
| 3 | M1의 e2e가 모두 통과한다. 바뀐 기대값은 목록으로 | `npm run e2e` 전체. 3.2의 표를 실제 결과로 채운 목록 |
| 4 | 첫 `sync`의 막는 시간을 재서 M1과 비교한다 | 5장 첫 두 줄 |
| 5 | WASM 크기와 첫 로딩 시간을 기록한다 | 5장 뒤 두 줄 |

### 다섯 검사 (`.routing/repo_checks.json`, 모두 `required_by: repository`)

| 검사 | 장마다 볼 것 |
|---|---|
| `npm run typecheck` | `pkg/*.d.ts`가 있어야 한다 → 빌드가 먼저 돈다(B) |
| `npm run lint` | 새 경계 규칙(B: `@/api/core`, D: `@/engine`) |
| `npm run test` | A: 기대값 변화 없음. B: `versions()`를 읽는 테스트. D: 3.2의 표 |
| `npm run engines` | B: web 산출물로 같은 11줄과 두 기록. C: 4장 |
| `npm run e2e` | A·B·C: 변화 없음. D: 3.2의 표 |

`repo_checks.json`이 `require_review: true`이므로 각 장에 독립 검토가 붙는다.

### e2e가 정말 WASM을 쓰는지

1. **리플레이의 판**: 끝난 전투의 기록을 `GameApi.replay()`로 받아 `ruleVersion === "core-2"`인지 보는 단언을 기존 `e2e/replay.spec.ts`에 한 줄 넣는다. 이 문자열은 `versions()`에서만 온다.
2. **받은 파일**: 같은 e2e에서 `performance.getEntriesByType("resource")`에 `.wasm`이 있고, 그 URL을 다시 받아 `crypto.subtle.digest`로 낸 SHA-256이 디스크의 `src/api/core/pkg/*_bg.wasm`과 같은지 본다.
3. **TS 엔진이 없다**: 번들 grep(2장의 3번).
4. `past-1`의 손실이 TS 값(555·723)이 아니라 코어 값이라는 것 자체가 증거다(`results.spec.ts:28-29`).

### testing_mode 권고

| 장 | 권고 | 이유 |
|---|---|---|
| A | `preserve_behavior` | 구조만 바꾼다. 기존 테스트와 e2e가 하나도 바뀌지 않고 통과하는 것이 합격선이다 |
| B | `test_first` | 실패하는 확인을 먼저 쓸 수 있다: vitest에서 `versions()`가 `core-2`, e2e에서 `.wasm`이 실린다, `engines`가 web 산출물로 같은 해시 |
| C | `test_first` | 기대값이 먼저 있다: 고정 기록의 끝 해시, #48의 대조 자료(`fog.json` 등), "JSON의 수는 모두 `i32` 정수"와 "미식별 접촉은 세 키"라는 단언, 네이티브 = WASM |
| D | `preserve_behavior` | 기존 테스트가 명세다. 바뀌는 기대값은 3.2의 표로 먼저 확정하고(표 밖의 변화는 결함으로 본다) 구현한다 |

## 7. 되돌리기 비싼 결정, 열린 질문, 위험

### 되돌리기 비싼 결정

| 결정 | 왜 비싼가 | 권장 |
|---|---|---|
| 경계의 값 표현(JSON·정수만) | 모든 내보내기와 TS 조립, M3 서버가 이 모양에 기대게 된다 | 1.4 (나). 내보내기를 "평범한 Rust 함수 + 얇은 감싸개"로 두면 나중에 표현만 바꿀 수 있다 |
| 지연 경계의 사본을 핸들(Rust)에 둔다 | `BattleSim`의 모양과 M3 서버의 설계를 정한다 | 1.4 (마). H1과 ADR이 이미 이 방향이다 |
| `BattleSim`에서 `truth()`를 없앤다 | 가짜 서버 전체와 테스트 대역이 따라 바뀐다 | 1.3. 그래서 A를 따로 떼어 동작 변화 없이 먼저 한다 |
| 판 문자열과 고정 기록의 자리 | 기록 파일과 e2e 기대값이 묶인다 | 판은 코어 한 곳에서만 읽는다. 기록은 한 곳에 둔다(4장) |

산출물을 커밋할지(Q2)와 초기화 방식(1.4 (다))은 되돌리기 싸다. 파일 몇 개와 스크립트 몇 줄이다.

### 열린 질문

**Q1. [#48 B 의존] 임의의 `Sight`로 접촉·잔상 목록을 만드는 공개 함수가 있는가.**
핸들은 경계에서 사본으로 목록을 만들어 굳혀야 한다. `Battle::view(side)`가 `State.sight`만 읽는다면 #49가 쓸 수 없다. 권장: #48 B가 `view`의 접촉·잔상 부분을 `&Sight`를 받는 공개 함수로 나눈다. B가 이미 닫혔으면 지시서 C가 코어에 공개 감싸개를 더한다(규칙 변화 없음, `coreHashes` 11줄이 그대로임으로 증명).

**Q2. [호스트 결정] 산출물을 커밋할지, 검사 앞에서 만들지.**

| 후보 | 장점 | 단점 |
|---|---|---|
| 커밋한다(`pkg/`를 저장소에) | Rust 없는 기계와 CI의 `typecheck`·`test`·`e2e`가 그대로 돈다 | #50~#54가 코어를 병렬로 고친다 → 이진 파일이 병합마다 충돌한다. 낡은 산출물을 잡는 검사가 따로 필요하고, 바이트 비교는 기계마다 경로가 달라 어긋날 수 있다[추측] |
| **만든다**(`pkg/`는 `.gitignore`) | 낡을 수 없다. 충돌이 없다 | `dev`·`build`·`test`·`typecheck`·`e2e` 앞에 `build-wasm.sh`가 돈다(npm의 `pre*` 스크립트). CI의 세 작업에 Rust·wasm32·wasm-bindgen CLI 0.2.130 설치가 더해진다(지금은 `engines`만, `.github/workflows/ci.yml`). Rust가 없는 개발 기계는 화면도 못 띄운다 |

권장: **만든다.** CI는 작업 하나가 만들어 산출물로 넘기거나 작업마다 캐시를 쓴다(B가 정한다). 이 기계는 wasm32 빌드에 C 링커가 필요 없다[측정: 지금도 `engines.sh:20`이 그렇게 돈다]. 배포 호스트에 Rust가 없다는 것이 드러나면 그때 커밋으로 바꾼다.

**Q3. [제품 의도] WASM 초기화가 실패하면 화면에 무엇을 보이는가.**
권장: 화면을 바꾸지 않는다. 대리 객체의 모든 호출이 `ApiError("unavailable")`로 거부되고, 화면은 지금 가진 오류 상태를 보인다(예: `BattleView.tsx:70,93`). "이 브라우저는 지원하지 않습니다" 같은 전용 안내는 문구와 화면이 바뀌는 일이라 #49 밖이다. 필요하면 따로 이슈로.

**Q4. [제품 의도] 지원 브라우저의 아래쪽 경계.**
글루는 `externref`(reference types)와 `TextDecoder`를 쓰고 `BigInt`는 쓰지 않는다[측정: `pkg-web/raw.js`]. 지금의 Rust 기본 설정으로 만든 `.wasm`은 최근 몇 해의 Chrome·Firefox·Safari에서 돈다[추측: 버전 표를 확인하지 않았다. 네트워크 조사 금지]. PRD에 지원 범위가 적혀 있지 않다(`docs/`에서 찾지 못함). 권장: e2e가 도는 Chromium을 기준으로 두고, 다른 브라우저는 M2 마감 때 손으로 한 번 열어 본다.

**Q5. [기술] 정찰 거부의 네 갈래.**
코어는 `PatrolUnavailable` 하나를 주고(`orders.rs:16-29`), TS는 `patrolRange`로 `wrong_branch`·`patrol_out`·`bad_hex`·`out_of_range`를 가른다(`engineSim.ts:167`). `patrol_range`는 코어에서 비공개다(`orders.rs:134`). 권장: 공개 범위만 넓혀(`pub`) 경계 크레이트가 같은 표로 가른다. 식을 경계에 베끼지 않는다.

**Q6. [기술] `past-1` 같은 고정 전투의 시드.**
권장: 시드는 그대로 두고 기대값만 고친다. 판정과 점수는 그대로이고 손실 두 수만 바뀐다[측정 M-4]. 시드 0·1·2·4·9·10·12는 win(3:8), 3·5·6·7·8·11은 decisive_win(0:11)이었다[측정 M-4]. 시드를 바꿔야 할 일이 생기면 이 목록에서 고른다.

**Q7. [기술] `EngineSim`을 #55까지 남기는가.**
권장: 남긴다. 이슈가 "TS 엔진은 여기서 지우지 않는다"고 했고, 같은 날 같은 기계의 TS 기준 측정(5장)과 `fog.boundary.test.ts`가 쓴다. 실행 경로에서는 빠지고 lint가 그것을 지킨다(2장).

### 위험

| 위험 | 가능성·영향 | 대응 |
|---|---|---|
| `next dev`(Turbopack 개발 모드)나 vitest 변환기가 글루의 `new URL(…wasm)`을 다르게 다룬다 | 보통·B가 막힌다 | B의 첫 확인. 안 되면 `public/`에 두고 `init("/…_bg.wasm")`으로 URL을 직접 준다[측정 M-5: `public/`의 파일도 `application/wasm`으로 온다. 다만 `max-age=0`] |
| 번들 크기 | 낮음 | 지금 290 KB(gzip 97 KB). serde_json과 경계 코드로 늘어난다[추측: +60~150 KB]. 기록만 하면 된다(수용 기준 5). 기계에 `wasm-opt`가 없다 |
| Rust 패닉 = WASM 트랩 | 낮음·그 뒤 모든 핸들이 못 쓰게 된다 | 경계의 입력 검사는 `Result`로(지금의 `replayHash`가 `'error: …'`를 돌려주는 방식). 트랩이 나면 `WasmSim`이 `ApiError("unavailable")`로 바꾼다. 새 의존성(패닉 훅)은 넣지 않는다 |
| CSP | 지금은 없음 | CSP를 켜는 날 `'wasm-unsafe-eval'`이 필요하다(Next 문서 `content-security-policy.md:721`). M3·M4에 넘긴다 |
| 핸들 메모리 | 낮음 | 재생 화면을 여러 번 열면 핸들이 쌓인다. 해제는 `FinalizationRegistry`에 맡긴다[추측]. WASM 메모리는 줄지 않는다 |
| 테스트 이전의 양 | 높음·D가 커진다 | 9개 테스트 파일이 `@/engine`이나 `EngineSim`에 기댄다(3.2). A를 먼저 해서 줄이고, 상태를 고치는 테스트는 `EngineSim` 위에 남긴다 |
| 각본 대역 테스트가 핸들 안의 "굳히기"를 지키지 못한다 | 보통 | 3.4의 추가 테스트 하나와 옮긴 `fog.engine.test.ts` L=1 |
| #48 B의 모양이 계획과 다르게 끝난다 | 보통 | C를 #48 B 병합 뒤에 내고, 그때 1.1의 표와 Q1을 대조한다 |
| CI 시간 | 보통 | Rust 설치가 세 작업에 더해진다(Q2). 캐시나 산출물 전달로 줄인다 |

## 8. #53·#55·M3에 넘기는 것

- **#53**: `scripts/gen-core-data.mjs`의 입력은 `src/engine/data/*.json`이다. D 뒤에는 실행 중 자료가 코어에서만 온다. #53이 그 JSON을 고치고 생성기를 돌리면 화면이 따라온다. `dataVersion`이 바뀌므로 고정 기록과 3.2의 기대값을 다시 딴다. `data.ts:35-59`의 가짜 출처 표기는 #49가 건드리지 않는다.
- **#55**: 지울 것은 `src/engine/**`, `fake/engineSim.ts`와 그 테스트, `fog.boundary.test.ts`(D의 대조표에서 Rust로 옮기지 못한 것이 있으면 여기서 정리), `perf.long.test.ts`의 TS 줄, lint 예외 한 줄이다. `gen-core-data.mjs`의 입력 디렉터리를 `src/engine` 밖으로 옮겨야 한다.
- **M3**: `fromTruth` 어댑터, `fog.ts`, 각본 대역, 대리 객체는 가짜 서버와 함께 사라진다(`docs/checks/m1.md` 5장). 실제 서버가 전투를 저장하려면 `Live`의 사본(진영별 `shown`·굳힌 목록·`asOf`)을 상태 바이트 옆에 따로 저장해야 한다(상태와 해시 밖이므로 `save()`에 들어 있지 않다). `resolve`는 신뢰할 수 있는 서버 안에서만 부른다(C11).

## 9. 측정 기록과 확인하지 않은 것

모두 `/tmp/wf49-plan/`의 일회성 실험이다. 도구: cargo 1.100.1, wasm-bindgen 0.2.130, Node 24.21.0, Next.js 16.5.1, Chromium 159.0.8154.6(Playwright).

- **M-1** 세 target의 `.wasm`이 같다. wf-48 작업 트리에 있던 `rules_core.wasm`(2026-12-17 빌드, B 단계의 커밋 전 작업이 섞였을 수 있다)에 `wasm-bindgen --target web|nodejs|bundler`를 돌렸다. `_bg.wasm`의 SHA-256이 셋 다 `491074ae…2cb8fd5`. 글루만 다르다(web 6,147 B, nodejs 2,584 B, bundler 225 + 2,366 B).
- **M-2** 크기 기준선(내보내기가 `coreHashes`·`replayHash`뿐인 지금의 코어. #49의 산출물이 아니다): rustc 출력 301,041 B(gzip -9 103,395 B), wasm-bindgen 뒤 290,480 B(gzip -9 96,686 B).
- **M-3** web 글루를 Node에서 `initSync({ module })`로 실었다: 8.2 ms, `replayHash(new Uint8Array())` → `"error: Decode(Short)"`. `WebAssembly.compile` 6.1 ms.
- **M-4** 코어로 본 `past-1`(네이티브, `probe::auto_setup`: 다부, 공격 북한군 대 방어 국군, 180분, 부대 id는 `u1…`): 시드 0 → 공격 3 : 방어 8, 손실 공격 654 · 방어 533, 방어측 win, 부대 35, 저장 9,460 B. 다른 시드의 판정은 Q6. 다부 국군 대 북한군 시드 12345의 2,160분은 311 ms, 저장 9,178 B.
- **M-5** 임시 Next.js 앱(클라이언트 컴포넌트가 web 글루를 가져온다, 설정 파일 없음)을 `next build` → `next start`로 띄우고 머리 없는 Chromium으로 세 번 열었다. `.wasm`이 `/_next/static/media/raw_bg.<해시>.wasm`(290,480 B)으로 나오고 `application/wasm`, `cache-control: public, max-age=31536000, immutable`, gzip 전송 97,629 B. `init()` 39.6 · 30.0 · 32.1 ms, 페이지 결과까지 460 · 272 · 310 ms. 메인 스레드의 `new WebAssembly.Module` 1.4~1.5 ms, `compileStreaming` 8.7~10.9 ms. `public/`의 같은 파일은 `application/wasm`, `max-age=0`. 페이지는 정적으로 미리 렌더링됐다(서버 쪽에서 글루를 가져와도 빌드가 된다).

**확인하지 않은 것**

- `next dev`에서의 싣기. 프로덕션 빌드만 봤다.
- vitest 안에서 글루를 가져오는 것. 맨 Node에서만 봤다.
- TypeScript 프로젝트에서의 형 검사(임시 앱은 JS였다). `wasm-bindgen`이 `.d.ts`를 같이 낸다.
- `e2e/scenarios.spec.ts`·`battle.spec.ts`가 새 코어에서 통과하는지. e2e는 돌리지 않았다(지시서의 금지).
- 가짜 서버를 거친 따라잡기 시간. 네이티브 걸음만 쟀다.
- #48 B의 실제 `view.rs`. 다른 작업자의 진행 중인 트리라 읽지 않았다.
- 브라우저 버전별 지원 표, 클래스 글루의 `FinalizationRegistry` 등록, `rules_replay::parse`의 모르는 필드 처리.
- `past-1`의 손실 533·654는 부대 id가 다른 설정으로 잰 값이다. id는 결과에 영향이 없다고 보지만[추론] 실제 값은 D가 딴다.
