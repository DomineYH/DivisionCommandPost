# WO-wf55-plan-r1 — #55 「M2: 데모 엔진 걷어내기」 구현 계획

- task_id: wf-55 · role: planner · 기준 커밋 79b1a24 (읽기 전용 worktree) · 작성 2026-12-21
- 표시: **[measured]** 이 계획을 쓰며 직접 돌리거나 읽어 확인, **[inferred]** 읽은 것에서 추론, **[guess]** 확인하지 못함.
- 실험은 `/tmp/wf55-plan/`의 사본에서만 했다(부록 6). 저장소 파일은 고치지 않았다. e2e는 돌리지 않았다.

## 0. 한 장 요약

1. **지워도 출하물은 그대로다.** 데이터 판은 `CATALOG`의 정규 바이트의 SHA-256이고(`crates/replay/src/lib.rs:52-57`), 그 바이트는 값만 담는다. `DEMO`를 갈라도 고정 리플레이 5건이 같은 데이터 판으로 읽히고 같은 끝 해시로 끝난다 [measured, 부록 6-B].
2. **권장안**: 코어의 `DEMO`는 지우지 않고 **값이 굳은 시험 자료 `FIXED`**로 이름을 바꿔 남긴다(생성기는 더 만들지 않는다). `CATALOG`는 전장·시나리오·날씨를 스스로 갖는다. 해시 탐침(`core_hashes`)은 자료를 인자로 받아, 출하 WASM은 출하 자료로, 기준 해시(`golden_hashes.txt`)는 `FIXED`로 돈다. 이 모양에서 시험 자료는 출하 WASM에 들어가지 않는다 [measured, 부록 6-C: 지금은 들어 있다].
3. **TS 대조 자료(`crates/core/tests/fixtures/*.json` 11개)는 굳은 회귀 기준으로 남긴다.** 다시 만들려면 #55 직전 커밋을 꺼내야 한다는 것을 머리말에 적는다.
4. **원본 JSON은 `docs/research/data/`로 옮긴다**(H9). `nations.json`은 데모의 찌꺼기가 아니라 게임 규칙 값 전부와 식의 척도 기준의 원본이다(`scripts/stat-table.ts:199,235`, `docs/research/stat-formulas.md:31,51`).
5. **지시서 둘, 차례로**: A(코어 쪽: 시험 자료 굳히기, 탐침, 가드) → B(TS 쪽: 대체 테스트 → JSON 이사 → 삭제 → lint → 문서와 이슈 대응표). 경계마다 다섯 검사.
6. 사용자에게 물을 것은 둘이다(5.2의 Q1·Q2): 굳은 시험 자료와 굳은 대조 자료를 저장소에 남기는 것이 "걷어냈다"에 맞는가.

## 1. 목록(실측)

### 1.1 `@/engine`(또는 `src/engine` 경로)을 가져오는 곳 [measured: grep, 79b1a24]

`src/engine/` 밖에서 import하는 파일은 일곱이다. 상대 경로로 가져오는 곳은 없다.

| 파일:줄 | 무엇을 | 갈래 |
|---|---|---|
| `src/api/fake/engineSim.ts:3-18` | `buildRoster`, `createBattle`, `MAPS`, `patrolRange`, `SCENARIOS`와 형 10개 | 테스트 대역(운영 경로 아님: `eslint.config.mjs:40-46`, `src/api/boundary.test.ts:35-39`) |
| `src/api/fake/engineSim.test.ts:5` | 형 `BattleSetup` | 테스트 |
| `src/api/fake/fog.boundary.test.ts:11` | 형 `State` | 테스트 |
| `src/api/fake/fog.core-fixtures.test.ts:9` | `NATIONS`, 형 `NationId` | 테스트(코어 대조 자료 `fog.json`·`view.json`을 쓴다) |
| `src/api/core/data.test.ts:9` | `* as ts`(전장, `zone`, `canPlace`, `dist`) | 테스트 |
| `src/api/fake/perf.long.test.ts:14` | `autoDeploy`, `MAPS`, `NATIONS`, 형 `MapId` | 테스트(`PERF_OUT`일 때만, CI 밖) |
| `src/api/fake/rooms.test.ts:6` | `NATIONS`(연대·사단 이름 문자열) | 테스트 |

- `engineSim`을 거쳐 TS 엔진에 기대는 테스트: `wasmSim.test.ts:8`, `perf.long.test.ts:9`, `fog.boundary.test.ts:5`, `fog.core-fixtures.test.ts:6`, `engineSim.test.ts:4`.
- **운영 코드가 TS 엔진을 가져오는 곳은 0이다.** lint가 막고(`eslint.config.mjs:48-53`) 테스트가 그 규칙을 본다(`src/api/boundary.test.ts:46-49`).
- import가 아닌 경로 읽기: `scripts/gen-core-data.mjs:12`(`scenarios`, `weather`, `maps/*`), `scripts/stat-table.ts:320`(`nations.json`), `scripts/extract-demo-data.mjs:6,14`(지울 파일).
- 설정에서 이름으로 가리키는 곳: `eslint.config.mjs:8,30-33,48-98`, `src/api/boundary.test.ts:36,44-52`.

### 1.2 `src/engine/**`의 테스트 → Rust 테스트 (수용 기준 2의 대응표 초안)

Rust 쪽 짝은 테스트 이름과 파일 머리말로 맞췄다 [inferred]. 단언을 줄 단위로 맞춘 것은 아니다. 지시서 B가 이슈에 올리기 전에 "없음"과 "약함"으로 적힌 줄을 다시 본다.

| TS 테스트(건수) | 단언하는 것 | Rust 테스트 | 처리 |
|---|---|---|---|
| `battle.test.ts`(4) | 거부 사유 코드, 이동 중 포병, 거부는 상태를 안 바꿈, AI 명령은 한 번만 걷힘 | `crates/core/src/tests/intake.rs::{reject_reasons, moving_artillery_cannot_fire, a_rejected_order_leaves_the_state_unchanged, ai_orders_are_taken_once_and_taking_keeps_the_hash}` | 있음 |
| `decisions.test.ts`(14) | D1·D2·D2b·D3·D5·U1·C2·C3 결정의 문장 | `crates/core/src/tests/decisions.rs`의 14개(`d3_unit_losses_…` ~ `d5_each_side_picks_its_commander`), 이름이 하나씩 짝이다 | 있음 |
| `knowledge.test.ts`(3) | 장부는 관측 순간의 사본(O2), 숨은 값은 판단에 안 쓰임(O1) | `crates/core/src/tests/knowledge.rs`의 3개 | 있음 |
| `determinism.test.ts`(6) | 같은 시드·입력 = 같은 해시 / 시드가 다르면 다름 / 시드 0 = 12345 / 읽기는 결과를 안 바꿈 / 저장·복원 / 금지 의존 없이 한 판 | `crates/core/tests/determinism.rs::{d1_…, d2_…, d3_…, d7_…, d4_d8_…}`, 시드 0은 `crates/core/src/rng.rs:52-53`, 금지 의존은 `scripts/engines.sh:9-15`(clippy `float_arithmetic`, 글자 검사) | 있음(마지막은 테스트가 아니라 engines 검사) |
| `rules.test.ts`(51) | 날씨, 거리·시야선, `aiPick`, `buildRoster`, `autoDeploy`가 데모 HTML과 같다 | `crates/core/tests/parity.rs::{weather_exactly, distances, line_of_sight_differs_only_on_ties, line_of_sight_regressions, ai_picks, rosters, automatic_deployment, placeable_hexes}` | 있음. 기대값은 TS가 쓴 대조 자료다(2.3) |
| `data.test.ts`(7) | JSON = 데모 HTML의 자료(4건), JSON이 작다(1), 오라클 하네스(2) | 앞의 4건은 `parity.rs::{demo_data, prepared_maps}`(코어 자료 = TS가 읽던 값) | 4건 있음. 나머지 3건은 버린다: 오라클과 번들용 JSON이 없어진다 |
| `parity.test.ts`(12), `parity.long.test.ts` | 데모 HTML과 TS 이식본의 매 분 추적이 같다 | **없음** | 버린다. 두 쪽이 모두 없어진다. 코어는 TS와 해시가 같을 수 없다(#45 "이렇게 나눈 이유"). 전투 전체의 회귀는 `tests/golden.rs`의 `battle.*`·`view.*`와 고정 리플레이 5건이 잡는다 |
| `core-fixtures.test.ts`(9) | 대조 자료 9개가 지금 TS 엔진의 값이다 | (자료를 읽는 쪽이 `parity.rs`) | 버린다. 자료는 굳힌다(2.3) |
| `boundary.test.ts`(38) | 화면은 엔진을 못 가져옴(12), 엔진 코드는 DOM·시각·난수·앱 코드를 못 씀(26) | 앞의 것은 새 lint 규칙과 `src/api/boundary.test.ts`(3.1). 뒤의 것은 `scripts/engines.sh:9-15`와 `crates/core/Cargo.toml`의 lint | 있음(자리를 옮긴다) |
| `stats.long.test.ts` | TS와 코어의 통계 대조(CI 밖) | `crates/core/examples/ai_battles.rs`가 코어 쪽 절반 | 버린다. 결과는 #47 기록에 있다 |

### 1.3 TS 엔진을 대역·오라클로 쓰는 `src/api` 테스트

| 테스트 | 단언하는 것 | 대신하는 것 | 처리 |
|---|---|---|---|
| `fake/engineSim.test.ts`(5) | 어댑터의 좌표·메모·사건 변환, 죽은 부대 명령 거부, 입력 기록의 재생 | 죽은 부대: `crates/core/src/tests/intake.rs:113-116`, `crates/wasm/tests/live.rs:291-292,344`. 사건: `crates/core/src/tests/view.rs::events_are_picked_by_what_the_side_saw`. 재생: `crates/wasm/tests/live.rs::the_record_of_a_battle_plays_to_the_same_end` | **삭제**(어댑터와 함께) |
| `fake/fog.boundary.test.ts`(4) | F-1 후퇴한 적은 본 자리에, F-2 못 본 손실은 점수에 없음(2), AI 공격의 기록 칸 | `tests/view.rs::f1_a_retreat_in_the_minute_of_the_assault_is_shown_where_it_was_observed`, `tests/sight.rs::{losses_of_a_unit_out_of_sight_are_not_counted, losses_of_a_unit_spotted_and_routed_in_one_minute_are_counted}`, `tests/view.rs::an_ai_attack_is_noted_at_the_ledger_hex_or_nowhere` | **삭제**. 가짜 안개(`fog.ts`)는 각본 대역 테스트(`fog.test`, `fog.e2e`, `leaks`)가 계속 본다 |
| `fake/fog.core-fixtures.test.ts`(2) | `fog.json`, `view.json`이 지금 TS의 값이다 | 읽는 쪽: `parity.rs::the_sight_of_a_side`, `tests/view.rs::figures_of_own_units` | **삭제**. 자료는 굳힌다 |
| `fake/wasmSim.test.ts` 「minute 0 … equals the TypeScript engine's」(4) | 0분에 WASM이 내는 값 = TS 엔진의 값(정원·시야 칸 제외) | 경계 JSON = 코어 상태: `crates/wasm/tests/live.rs::a_refresh_every_minute_shows_the_ledger_of_the_minute`, `crates/wasm/tests/replay.rs::frames_show_the_battle_as_walked_from_the_start` | TS 비교는 **삭제**. TS가 필요 없는 두 줄(`wasmSim.test.ts:53-54`: 시각·끝·AI 명령·입력·판)은 남긴다 |
| 같은 파일 「the same keys and types …」(1) | 12시간 동안 나온 값의 모양(키와 형)이 TS와 같다 | 없음(Rust는 JS 쪽 모양을 보지 않는다) | **굳힌다**: TS와 같은 것을 확인한 그 커밋에서 `shapesOf(new WasmSim(dabu))`를 vitest 스냅숏으로 적고, 다음 커밋에서 TS 쪽을 지운다. "갈래마다 한 번은 나왔다"는 단언(`:101-105`)은 남긴다 |
| 같은 파일 `:203` | `setupOf(bad)`도 거부한다 | — | 그 한 줄만 삭제 |
| `core/data.test.ts:48` 「the maps are those of the TypeScript engine」 | `coreData()`가 만든 전장 = TS 전장 | 코어 자료 자체는 `parity.rs::{demo_data, prepared_maps}` | **작은 손 기대값**으로 바꾼다: 다부동의 크기, 목표 이름·점수, 지형별 칸 몇 개(값은 지우기 전의 통과 상태에서 적는다) |
| `core/data.test.ts:121,132` | `zone`·`canPlace`(전 칸·전 항목), `dist`(전 칸 쌍) = TS | 코어 함수는 `parity.rs::{placeable_hexes, distances}`. **경계 함수가 코어 함수와 같다는 테스트는 찾지 못했다** [measured: `crates/wasm/tests/data.rs`의 다섯 테스트 이름] | **옮긴다**: `crates/wasm/tests/data.rs`에 경계의 `zone`·`can_place`·`dist` = 코어의 값(전 칸) 테스트 하나 |
| `fake/rooms.test.ts:16,18,29` | 부대 이름에 연대·사단 이름이 붙는다 | — | `NATIONS.…`를 문자열로 바꾼다("제19연대", "제13보병사단", "제11연대": `data_catalog.rs`의 `regs`, `div`) |
| `fake/perf.long.test.ts` | TS와 WASM의 분당 시간(CI 밖) | `fake/wasmPerf.long.test.ts`가 WASM 쪽 | **삭제**. 잰 값은 `docs/checks/m2.md:43-60`에 있다 |

검토 `WO-wf53-revC-r1` F2가 적은 것(`aiPick`·`buildRoster`·`autoDeploy`의 정확한 값은 `parity.rs::{ai_picks, rosters, automatic_deployment}`와 `tests/dataset.rs`가 잡는다)은 권장안에서 그대로 성립한다: `parity.rs`와 그 자료가 남는다.

### 1.4 코어에서 `DEMO`에 기대는 것 [measured: grep]

| 곳 | 쓰임 | 권장안에서 |
|---|---|---|
| `crates/core/src/data_demo.rs` | `DEMO`의 정의(생성물, 58 KB: 편제 22 KB, 전장 33 KB) | `data_fixed.rs`로 이름을 바꾸고 굳힌다(생성기에서 뺀다) |
| `crates/core/src/data_catalog.rs:9` | `..DEMO`로 전장·시나리오·날씨를 빌린다 | 스스로 갖는다 |
| `crates/core/src/probe.rs:17-37,138-189` | `core_hashes`(출하 WASM이 `coreHashes`로 내보낸다: `crates/wasm/src/lib.rs:25-28`) | 자료를 인자로 받는다 |
| `crates/core/src/probe.rs:56-64` | `auto_setup`, `deployed`(`DEMO` 고정) | 시험 자료 고정으로 남긴다(테스트 전용) |
| `crates/core/src/tests/{kit,decisions,doctrine,intake,leaks,save,sight,view}.rs`, `src/ai/think.rs:224-277` | 규칙 테스트의 자료 | 이름만 바꾼다 |
| `crates/core/src/tests/dataset.rs:14,180` | 두 자료에 불변식, `CATALOG`와 `DEMO`의 구조 비교 | 불변식은 둘 다 유지. 구조 비교는 걷고 문구 단언 다섯(`:196-199`)만 `CATALOG`로 남긴다 |
| `crates/core/tests/{determinism,replay}.rs` | 결정론, 리플레이 | 이름만 바꾼다 |
| `crates/core/tests/parity.rs` + `tests/fixtures/*.json` 11개(1.23 MB) | TS 대조 | 굳은 회귀 기준(2.3) |
| `crates/core/tests/golden.rs`, `golden_hashes.txt` | 모듈 해시 14줄 | `FIXED`의 해시로 남는다. **파일은 한 글자도 바뀌지 않아야 한다** |
| `crates/core/examples/ai_battles.rs` | TS 통계 대조의 코어 쪽, 전투 시간 재기 | 이름만 바꾸고 머리말을 고친다(5.2의 Q5) |

출하 경로(`crates/wasm/src/**`, `crates/replay/src/**`)는 `SHIPPED`만 읽는다 [measured: grep]. 단 `coreHashes`를 거쳐 `DEMO`가 출하 WASM에 실려 있다(부록 6-C).

## 2. design_note

### 2.1 data_shape / state_owners — 값의 원본

| 무엇 | 지금 | 걷어낸 뒤(권장) |
|---|---|---|
| 편제의 구조·이름·게임 규칙 값, 식의 척도 기준 | `src/engine/data/nations.json` | `docs/research/data/nations.json` |
| 전장 날짜·기후, 날씨 계수, 전장 칸 | `src/engine/data/{scenarios,weather}.json`, `maps/*.json` | `docs/research/data/` 아래 같은 이름 |
| 식·입력·기록·고친 문구 | `scripts/stat-table.ts`, `docs/research/data/{stat-inputs,*.records,catalog-text}.json` | 그대로 |
| 출하 자료(생성물) | `data_catalog.rs`(편제·교리) + `data_demo.rs`(전장·시나리오·날씨) | `data_catalog.rs` 하나에 다섯 필드 전부 |
| 시험 자료 | `data_demo.rs`(생성물, `--check`가 지킨다) | `data_fixed.rs`(굳은 파일. `golden_hashes.txt`의 `data` 줄이 지킨다) |
| TS 엔진용 로더 | `src/engine/data/{maps,nations,scenarios}.ts` | 삭제 |

- **옮길 곳 후보**: (S1) 전부 `docs/research/data/` — 생성기의 다른 입력이 이미 거기 있고(`scripts/gen-core-data.mjs:13`, `scripts/stat-table.ts:321-322`), #53 계획 1.2와 H9가 그 자리를 말했다. 고칠 곳은 두 줄이다(`gen-core-data.mjs:12`, `stat-table.ts:320`). 흠: 전장 칸 자료는 "조사"가 아니다. (S2) 전부 `crates/core/data/` — 쓰는 쪽 옆이지만 생성기 입력이 두 폴더로 갈린다. **권장 S1.** `git mv`와 두 줄이라 되돌리기 쉽다.
- **`nations.json`은 지울 수 없다.** `CATALOG`는 이 파일을 복제한 뒤 계산값 69칸과 고친 문구를 덮어쓴 것이다(`gen-core-data.mjs:113-127`). 식이 없는 칸은 이 파일의 값이 그대로 출하된다.
- **`stat-formulas.md`의 "데모" 열**은 그대로 둔다. `nations.json`을 읽는 열이고(`stat-table.ts:199,235`) "데모에서 물려받은 기준값"이라는 뜻이 옮긴 뒤에도 참이다(`stat-formulas.md:106`이 이미 그렇게 적는다). 이름을 바꾸면 생성 구간 전체와 `stat-table.test.ts`가 따라 바뀐다. 얻는 것이 없다.
- **생성기의 데모 유도 교리**(`gen-core-data.mjs:74-75`의 `demoDoctrine`)는 지운다. 그 결과(등급 0/1/2/1)는 굳은 파일에 값으로 남고, 옛 식과 새 식이 같다는 것은 Rust 테스트가 본다(`crates/core/src/ai/think.rs:257-268`). `src/research/catalog.test.ts:99-107`은 생성기의 그 가지를 보던 테스트라 함께 지운다.
- **`..DEMO` 공통 참조**는 방향을 끊는다: `CATALOG`가 `SCENARIOS`·`WX`·`MAPS`를 스스로 갖고, `FIXED`는 지금 파일 그대로(자기 전장 포함) 굳는다. 전장 자료가 두 Rust 파일에 겹치지만(33 KB) 시험 자료가 출하 자료의 어떤 변경에도 흔들리지 않는다. 출하 WASM에는 한 벌만 들어간다(부록 6-C).

### 2.2 boundary — 코어 규칙 테스트가 기대는 자료

| 후보 | 내용 | 장점 | 단점 |
|---|---|---|---|
| (가) 전부 `CATALOG` | `DEMO`를 지우고 테스트를 출하 자료로 | 자료가 하나. "데모 값"이 Rust에 없다 | 값이 바뀔 때마다 흔들린다. 지금 값으로 126개 중 **13개가 깨진다** [measured, 부록 6-A]. `npm run data`가 기준 해시를 무조건 다시 쓰므로(`scripts/data.sh:14-15`) 기준 해시가 규칙 변경과 값 변경을 가르지 못하게 된다. TS 대조 자료(전부 데모 값)는 쓸 수 없게 된다 |
| (나) 전부 굳은 시험 자료 | `DEMO`를 `FIXED`로 굳히고 규칙 테스트는 그것만 | 값 변경에 흔들리지 않는다. `npm run data` 뒤 `golden_hashes.txt`가 그대로면 규칙이 안 바뀐 것이다 | 출하 값에서만 나는 문제(범위, 예산, 배치 자리)를 못 본다 |
| (다) 섞는다 | 값이 전제인 테스트와 TS 대조·기준 해시는 `FIXED`, 자료에 따른 불변식은 두 자료 모두, 경계·리플레이는 `SHIPPED` | (나)의 장점 + 출하 값의 불변식 | 자료가 둘이라는 설명이 필요하다 |

**권장 (다).** 사실 지금이 이미 (다)다: `tests/dataset.rs:14`가 두 자료에 불변식을 돌리고, `crates/wasm/tests/**`와 `crates/replay/tests/parse.rs`는 `SHIPPED`로 돈다. 할 일은 `DEMO`에서 "TS 엔진이 읽는 것"이라는 뜻을 떼고 굳히는 것뿐이다.

- `#[cfg(test)]`에는 둘 수 없다. `crates/core/tests/*.rs`와 `examples/`는 테스트 설정 없이 지은 라이브러리에 붙는다 [Rust의 사실]. 그래서 `pub static FIXED`로 두고, 출하 경로가 부르지 않는다는 것을 engines의 글자 검사로 지킨다(교리 검사 `scripts/engines.sh:17-22`와 같은 방식): `crates/wasm/src`, `crates/replay/src`에 `FIXED`·`data_fixed`가 없다.
- (가)에서 깨진 13개의 갈래 [measured]: 값이 전제 6(`thresholds::supply_fills_a_round_in_151_minutes`, `knowledge::o2_…`, `doctrine`의 2건, `determinism::d1_…`, `think::the_demo_needs_…`), TS 대조 자료 5(`parity`의 4건, `view::figures_of_own_units`), 자료 비교 자체 1(`dataset::catalog_differs_…`), 기준 해시 1. 나머지 113개는 어느 자료로도 통과한다.
- 이름은 `FIXED`(파일 `data_fixed.rs`)를 권한다. `DEMO`라는 이름이 남으면 #56의 "데모 카탈로그가 저장소에 없다" 점검에서 매번 설명해야 한다.

### 2.3 TS 대조가 TS 엔진 없이 뜻하는 것

`crates/core/tests/fixtures/*.json` 11개는 두 TS 테스트가 쓴다: `src/engine/core-fixtures.test.ts`(9개), `src/api/fake/fog.core-fixtures.test.ts`(`fog`, `view`). 둘 다 지워진다.

| 후보 | 남는 것 | 잃는 것 |
|---|---|---|
| (F1) 굳은 회귀 기준으로 남긴다 | **다른 구현이 낸 기대값**: 거듭제곱의 오차 한계(2,000건), 시야선의 동률 목록, 걸음 비용(3,000건), 전투력 비(2,000건), 날씨·편성·배치의 정확한 값, 진영 장부, 내 부대 표시값 | 다시 만들 수 없다(#55 직전 커밋을 꺼내 TS 엔진을 돌려야 한다). 규칙을 일부러 바꾸면 그 테스트는 고칠 수 없고 지워야 한다. 저장소에 1.23 MB |
| (F2) 지운다 | 기준 해시(자기 값을 자기가 적은 것)와 규칙 테스트 | 기준 해시는 "바뀌었다"만 말하고 "틀렸다"는 말하지 못한다. 규칙을 일부러 바꾸며 기준 해시를 다시 쓸 때 함께 들어간 계산 오류가 보이지 않는다 |

**권장 F1.** M2는 규칙을 바꾸지 않으므로(#45 "경계") 남겨도 드는 값이 없고(`parity.rs` 17건, 2.4초 [measured]), 지우는 일은 뒤에 언제든 할 수 있지만 되살리는 일은 비싸다.

- `parity.rs:1-3`, `probe.rs:1-2`, `golden.rs:1-2`의 머리말을 고친다: 자료는 `<#55 직전 커밋>`의 TS 엔진이 마지막으로 낸 값이고, 깨지면 **고치지 말고** 까닭을 적은 뒤 그 테스트와 자료를 지운다.
- `golden_hashes.txt`의 모듈 해시는 뜻이 "TS = 네이티브 = WASM이 만나는 호출"에서 "규칙이 안 바뀌었다는 기준"으로 바뀐다. 네이티브 = WASM 대조는 출하 자료로 옮겨 간다(2.4).
- `tests/fixtures/{save-v1,state-v1,state-v2}.hex`는 TS와 무관하다(저장 형식). 건드리지 않는다.

### 2.4 candidates — 결정마다, 그리고 데이터 판·리플레이 판정

`DataSet`의 정규 바이트에는 `nations`, `scenarios`, `wx`, `maps`, `doctrine`의 **값**이 그 순서로 들어간다(`crates/core/src/data.rs:14-27`, `crates/core/src/canon.rs`의 `canon_struct!`). 어느 `static`에 사는지, 파일 이름, 원본 JSON의 경로는 들어가지 않는다.

| 결정 | 후보 | 데이터 판 `e5daf794…1a9c` | 고정 리플레이 5건 | 판정 근거 |
|---|---|---|---|---|
| 원본 JSON의 자리 | S1 `docs/research/data/` / S2 `crates/core/data/` | 그대로 | 그대로 | 생성물이 같은 글이면 같다. `node scripts/gen-core-data.mjs --check`가 본다 [inferred] |
| `DEMO` | (가) 지움 / (나)(다) `FIXED`로 굳힘 | 그대로 | 그대로 | `CATALOG`의 값이 같다. 전장·시나리오·날씨를 다른 모듈로 옮긴 사본에서 5건이 모두 읽히고 기록된 끝 해시로 끝났다 [measured, 부록 6-B] |
| `CATALOG`의 전장 | 스스로 가짐 / 공용 모듈 / `..FIXED` | 그대로 | 그대로 | 같은 값 [공용 모듈은 measured, 나머지는 inferred] |
| 해시 탐침 | 출하 자료로 / 시험 자료로(지금) | 그대로 | 그대로 | 탐침은 리플레이·데이터 판과 무관하다. WASM 크기만 다르다(부록 6-C) |
| TS 대조 자료 | F1 남김 / F2 지움 | 그대로 | 그대로 | 테스트 자료다 |
| **바뀌는 경우** | `nations.json`·`scenarios.json`·`weather.json`·`maps/*`·`catalog-text.json`·`stat-inputs.json`의 **값**이나 식을 고친다 | **바뀐다** | **다시 만들어야 한다** | 이 과제는 값을 고치지 않는다. 지시서에 금지로 적는다 |

판정을 지키는 검사: `crates/wasm/tests/versions.rs`, `crates/replay/tests/parse.rs::the_fixed_replays_end_in_the_hash_they_record`(데이터 판이 다르면 읽기부터 실패한다: `crates/replay/src/lib.rs:65-68`), engines의 리플레이 루프(`scripts/engines.sh:38-56`), 그리고 `git diff --stat -- crates/replay/fixtures src/api/core/catalog-notes.json`이 비어 있는 것.

### 2.5 decomposition — 지시서 둘, 차례로

삭제(TS)와 코어 쪽 이전은 **나눌 수 있다.** 서로 기대는 곳은 넷뿐이다: 생성기가 읽는 JSON 경로, `src/research/catalog.test.ts:99`, `scripts/data.sh`, 문서. JSON 이사는 B에 둔다. A에서 옮기면 TS 엔진의 로더가 폴더 밖 JSON을 가져와야 하는데 엔진의 lint 규칙이 막는다(`eslint.config.mjs:71`).

**지시서 A — 코어: 시험 자료를 굳히고 출하 자료를 세운다** (Rust, `scripts/`, `src/research/catalog.test.ts`)

1. `git mv crates/core/src/data_demo.rs crates/core/src/data_fixed.rs`, `DEMO` → `FIXED`(약 20개 파일의 이름 바꾸기), 머리말을 "굳은 시험 자료, 생성하지 않는다, 출하 경로는 읽지 않는다"로.
2. 생성기: `demo()`와 `demoDoctrine`을 지우고 `catalog()`가 다섯 필드를 다 쓴다. `data_catalog.rs`를 다시 만든다. `catalog.test.ts:99-107` 삭제.
3. `probe.rs`: `core_hashes_of(&'static DataSet)`. `crates/wasm/src/lib.rs:27`과 예제 `core_hashes`는 `SHIPPED`, `tests/golden.rs`와 `scripts/data.sh:14`는 `FIXED`(예제에 인자 하나).
4. `scripts/engines.sh`: 교리 검사의 허용 파일에 `data_fixed`를 넣고, 출하 경로에 `FIXED`가 없다는 검사를 더한다.
5. `tests/dataset.rs`: `DATA_SETS`의 이름, 구조 비교를 문구 단언으로.
6. `parity.rs`·`probe.rs`·`golden.rs`·`data.rs`의 머리말.

A의 끝에서 그대로여야 하는 것: `golden_hashes.txt`, `crates/core/tests/fixtures/**`, `crates/replay/fixtures/**`, `src/api/core/catalog-notes.json`, `data_catalog.rs`의 `NATIONS`·`DOCTRINE` 줄, `src/engine/**`(A는 TS 엔진을 건드리지 않는다).

**지시서 B — TS: 대신할 것을 먼저 놓고 지운다** (`src/`, `scripts/`, `eslint.config.mjs`, `docs/`, `Demo/`, `crates/wasm/tests/data.rs`)

1. 대체 테스트(TS 엔진이 아직 있는 커밋): 모양 스냅숏, 전장의 손 기대값, `rooms.test.ts`의 문자열, `crates/wasm/tests/data.rs`의 경계 = 코어 테스트, 파일이 없다는 테스트(빨강으로 시작).
2. JSON 이사와 경로 두 줄. `--check` 통과.
3. 삭제: `src/engine/**`, `Demo/`, `scripts/extract-demo-data.mjs`, `src/api/fake/engineSim.ts`와 1.3에서 삭제로 적은 테스트·줄.
4. lint와 `src/api/boundary.test.ts`(3.1).
5. 문서(3.3)와 이슈 #55의 대응표 댓글(1.2·1.3의 확정본).

- 순서는 A → B. B의 문서가 끝 상태를 적을 수 있고, B가 생성기를 고칠 때 A가 이미 줄여 놓았다. 두 지시서는 `scripts/gen-core-data.mjs`, `scripts/data.sh`, 문서에서 겹치므로 나란히 돌리지 않는다. 구현자 하나가 같은 worktree에서 차례로 한다.
- 지시서 수: 구현 2 + 지시서마다 독립 검증. 더 쪼개면 e2e를 도는 횟수만 는다.

## 3. 깨지는 것의 목록

### 3.1 lint 경계 규칙 (`eslint.config.mjs`)

| 줄 | 지금 | 고친 뒤 |
|---|---|---|
| `:8` | `doubles`에 `engineSim` | 뺀다 |
| `:30-33` | 화면(= `src/api` 밖)은 `@/engine`을 못 가져온다 | 이 묶음을 **`ignores` 없는 새 블록**으로 옮긴다: 저장소 어디서도 못 가져온다. 메시지는 "TS 규칙 엔진은 없다. 규칙은 `crates/core`다" |
| `:48-53` | `src/api`는 테스트와 `engineSim.ts`만 엔진을 가져온다 | 삭제(위 블록이 대신한다) |
| `:55-98` | 엔진 폴더 안의 규칙 셋(`src/engine/**`, `num.ts`, 테스트) | 삭제. `engineGlobals`, `transcendental`, `engineMessage`, `builtinModules` import도 쓰는 곳이 없어진다 |

`src/api/boundary.test.ts`: `:36`에서 `engineSim` 둘을 빼고, `:44-52`를 "어느 파일도 `@/engine`을 가져오지 못한다"(운영 파일, 테스트 파일, 화면 파일 하나씩)와 "지운 것이 없다"(`src/engine`, `Demo`, `scripts/extract-demo-data.mjs`, `src/api/fake/engineSim.ts`가 `existsSync`로 없다)로 바꾼다. `src/engine/boundary.test.ts`는 폴더와 함께 사라진다.

덧붙임: 없는 모듈을 가져오면 `tsc`가 먼저 실패한다. lint 규칙은 누가 폴더를 다시 만들 때를 막는다.

### 3.2 설정·스크립트·CI

| 곳 | 걷어낼 것 |
|---|---|
| `vitest.config.ts` | 없음 [measured: 엔진을 가리키는 설정이 없다] |
| `package.json` | 없음 [measured: 스크립트 10개 가운데 엔진을 가리키는 것이 없다]. `test`는 `vitest run src`라 지운 테스트만큼 줄어든다 |
| `.github/workflows/ci.yml` | 없음 [measured] |
| `scripts/engines.sh` | A의 4번. 그 밖에는 없음 |
| `scripts/data.sh:14` | A의 3번(기준 해시는 시험 자료로). `:13`의 `UPDATE_CORE_FIXTURES`는 `src/api/replay.test.ts`가 쓰는 이름이라 남는다 |
| `scripts/gen-core-data.mjs` | `:2,12,74-75,77-95,97-104,175`(A와 B) |
| `scripts/stat-table.ts` | `:320`(경로). `:32-33`의 까닭 글이 `src/engine/deploy.ts`, `orders.ts`를 가리킨다 → `crates/core/src`의 같은 규칙으로 고치고 `node scripts/stat-table.ts --write` |
| `scripts/extract-demo-data.mjs` | 삭제 |
| 환경 변수 | `PARITY_LONG`, `STATS_OUT`, `STATS_SEEDS`는 쓰는 곳이 없어진다(문서에서만 정리) |

### 3.3 낡는 문서

| 문서 | 낡는 곳 | 처리 |
|---|---|---|
| `docs/checks/m1.md:91,95` | 재생 일치와 데모 대조가 `src/engine/*.test.ts`와 `PARITY_LONG`을 가리킨다 | #56이 M1 점검을 다시 돌린다. 대신하는 검사(1.2)를 옆에 적는다 |
| `docs/checks/m1.md:155-159` | 걷어낼 것의 표 다섯 줄 | "M2에서 걷어냄(#55)"과 남은 것(`sim.ts`의 `BattleSim`은 M3)을 적는다 |
| `docs/checks/m2.md:7,91-94,99` | "TS 엔진은 테스트 대역으로만 남아 있고 #55가 지운다", 「TS 엔진과의 대조」, "`DEMO`는 … #55가 정리한다" | 끝 상태로 고친다: 시험 자료 `FIXED`, 굳은 대조 자료, 원본 JSON의 자리. `:43-60`의 잰 값은 기록이라 둔다 |
| `docs/adr/0001-determinism-contract.md` | `src/engine/*.ts:줄`과 `engineSim.ts:줄` 인용 94곳, `:351`("#55에서 TS 엔진이 없어지면 표를 다시 만들 수 없다") | 인용은 이식의 기록이라 고치지 않는다. 머리에 한 문장: 이 경로들은 `<#55 직전 커밋>`의 것이다 |
| `docs/research/stat-formulas.md` | 생성 구간의 까닭 글(`stat-table.ts:32-33`에서 온다) | 스크립트를 고치고 다시 만든다. "데모" 열은 둔다(2.1) |
| `docs/research/unit-data.md:3` | `nations.json`의 링크 | 새 경로 |
| `docs/research/doctrine-profiles.md:53,77,101`, `GLOSSARY.md:52` 등 | `src/engine/combat.ts:17` 같은 인용 16곳 | 살아 있는 문서라 `crates/core/src`의 같은 규칙으로 고친다 |
| `crates/core/src/**`의 주석 | TS 파일:줄 인용 21곳(`coef.rs:1`, `tests/*.rs:1` 등) | 두고 `coef.rs:1`에 커밋을 한 번 적는다 |
| `src/api/fake/{sim.ts:24, fromTruth.ts:5}` | `EngineSim`을 말하는 주석 | 고친다 |
| `src/components/battle/orders.ts:7` | "엔진 규칙(src/engine/orders.ts)과 같다" | **화면 컴포넌트라 건드리지 않는다**(#55 공통 조건). 이슈 댓글에 남긴다(Q4) |

## 4. 검증 계획

### 4.1 수용 기준 → 검사

| 수용 기준 | 검사 | 계속 지키는가 |
|---|---|---|
| ① 파일이 없다 | `src/api/boundary.test.ts`의 새 테스트(네 경로가 없다) | 예(`npm run test`) |
| ① `@/engine`을 가져오는 코드가 없다 | 전역 lint 규칙 + 그 규칙을 보는 `boundary.test.ts`의 사례 + `tsc` | 예(lint, test, typecheck) |
| ① lint 경계 규칙을 고쳤다 | `eslint.config.mjs`에 `src/engine`이라는 글자가 없다(검증자가 grep) | 한 번 |
| ② 대응표를 이슈에 남긴다 | 1.2·1.3의 확정본을 #55 댓글로. 검증자는 "있음"으로 적힌 Rust 테스트가 실제로 있고 도는지 `cargo test -p rules-core -- --list`로 맞춘다 | 한 번 |
| ③ 다섯 검사 | `npm run typecheck`, `lint`, `test`, `engines`, `e2e`(`.routing/repo_checks.json`) | CI |

### 4.2 걷어내기 전후에 앱 동작이 같다는 것

| 무엇 | 어떻게 | 기대 |
|---|---|---|
| 데이터 판 | `crates/wasm/tests/versions.rs`, `crates/replay/fixtures/*.json`의 `dataVersion` | `e5daf794b06aaa14a2a15b39372efa11543448465b9d14e29f3355157e731a9c` 그대로 |
| 고정 리플레이 5건 | engines의 리플레이 루프(네이티브 = WASM = 파일의 끝 해시, 경계 해시) | 통과, `git diff -- crates/replay/fixtures`가 비어 있다 |
| 규칙 | `tests/golden.rs` | 통과, **`git diff -- crates/core/tests/golden_hashes.txt`가 비어 있다** |
| 도감의 근거 | `node scripts/gen-core-data.mjs --check` | 통과, `catalog-notes.json` 그대로 |
| 화면 | `npm run e2e` | 지시서가 말하는 113건이 통과하고 `git diff --stat -- e2e app src/components src/api/types.ts`가 비어 있다 |
| 운영 경로 | `git diff --stat -- src/api/fake/{rooms,seed,battle,wasmSim,server,client,data}.ts src/api/{index,replayPlayer}.ts src/api/core/{index,data}.ts` | 주석 말고는 비어 있다 |
| WASM 크기 | `src/api/core/pkg/rules_wasm_bg.wasm`의 바이트와 gzip -9 | 전: 749,560 / 233,527 [measured, #53 C의 보고와 같다]. A 뒤: 약 744,300 / 233,400 [measured, 부록 6-C의 사본]. 늘면 까닭을 적는다 |
| 시험 자료가 출하물에 없다 | A 뒤의 `.wasm`에 시험 자료에만 있는 글("편제 12대")이 없다 | 0건(지금은 1건) [measured] |

### 4.3 지시서별 검사와 testing_mode

- **A**: 고쳐 쓰는 일이다. 새 동작이 없다. 기존 테스트 아래에서 고치고(`cargo test --workspace`, `npx vitest run src/research`), 4.2의 "그대로" 항목을 끝에서 확인한다. 새 검사는 engines의 글자 검사 하나다. 그 검사가 실제로 잡는지 한 번 보인다(출하 경로에 `FIXED`를 넣은 사본에서 실패).
- **B**: **대신할 것을 먼저, 지우기는 나중**. 스냅숏과 손 기대값은 TS 비교가 아직 통과하는 커밋에서 적는다(같다는 것을 그 커밋이 증명한다). 파일이 없다는 테스트는 빨강으로 시작해 삭제 뒤 초록이 된다.
- 도는 범위: 구현 중에는 건드린 테스트만(`npx vitest run <파일>`, `cargo test -p <크레이트> --test <이름>`). 지시서의 끝에서 다섯 검사를 한 번. e2e는 화면 코드가 안 바뀌므로 지시서마다 끝에서 한 번이면 된다.
- 독립 검증자가 볼 것: 4.2의 표, 대응표의 "있음"이 실제 테스트인지, 삭제한 테스트 가운데 1.3에 없는 것이 있는지(`git diff --stat`의 삭제 목록과 맞춘다).

## 5. 되돌리기 비싼 결정, 열린 질문, 위험

### 5.1 되돌리기 비싼 결정

1. **TS 엔진과 데모 HTML을 지운다.** git에서 되살릴 수는 있지만 그때의 자료와 규칙으로만 돈다. 대조 자료를 다시 만들 길이 그것뿐이 된다. → 직전 커밋을 문서 세 곳에 적는다.
2. **시험 자료를 굳힌다.** 굳은 뒤에는 `UnitItem`·`Nation`에 필드가 늘 때 `data_fixed.rs`를 손으로 고쳐야 한다(55줄). 그 대신 값은 다시는 흔들리지 않는다.
3. **해시 탐침을 출하 자료로 돌린다.** engines의 모듈별 네이티브 = WASM 대조가 시험 자료에서 출하 자료로 바뀐다. 되돌리면 시험 자료가 다시 출하 WASM에 실린다.
4. **원본 JSON의 자리.** 되돌리기 쉽다(`git mv`와 두 줄).

### 5.2 열린 질문

**제품 의도가 갈리는 것**

- **Q1. 데모 값이 "굳은 시험 자료"로 Rust에 남아도 "데모 카탈로그를 걷어냈다"인가**(#56 "데모 엔진과 데모 카탈로그가 저장소에 없다"). 권장: **남긴다**((다)). 출하 WASM과 `rules-replay`는 읽지 않고(검사가 지킨다), 데모의 수치는 어차피 `nations.json`에 원본으로 남는다(H9). #55 댓글과 `docs/checks/m2.md`에 "출하 경로에 없다, 시험 자료로만 있다"를 적어 #56이 그 문장으로 점검하게 한다. 글자 그대로 없애려면 (가)이고, 값이 바뀔 때마다 테스트와 기준 해시가 흔들린다.
- **Q2. TS가 쓴 대조 자료 11개를 남기는가**(#55 본문 "대조용 자료를 지운다"의 목록에는 `src/engine/testkit/`, `parity*.test.ts`, 데모 HTML만 있다). 권장: **남긴다**(F1). 지우려면 `parity.rs`와 `view::figures_of_own_units`도 함께 지운다.

**host가 정할 것**

- **Q3. #54와의 순서.** 같은 때 만들어지는 `crates/core/examples/balance.rs`가 `DEMO`나 `probe::auto_setup`을 쓰면 A의 이름 바꾸기와 부딪친다. 권장: #54가 병합된 뒤 A를 내거나, A의 지시서에 "`balance.rs`에 `DEMO`가 있으면 같은 이름 바꾸기를 한다"를 넣는다. 그 파일은 읽지 못했다 [guess].
- **Q4. `src/components/battle/orders.ts:7`의 낡은 주석.** 권장: 두고 이슈 댓글에 남긴다(화면 컴포넌트를 고치지 않는다는 조건). 주석 한 줄을 허락할지는 host가 정한다.
- **Q5. `crates/core/examples/ai_battles.rs`.** TS 쪽 짝이 사라진다. 권장: 지우지 않고 이름과 머리말만 고친다. "전투 하나에 걸리는 시간"을 재는 데 쓰이고(`ai_battles.rs:2`) #56이 그 값을 잰다. 출하 자료로 돌릴지는 #56의 일이다.
- **Q6. 원본 JSON의 자리 S1.** 권장대로면 묻지 않아도 된다. 전장 칸 자료가 `docs/` 아래 있는 것이 걸리면 S2.

### 5.3 위험

| 위험 | 막는 것 |
|---|---|
| 삭제한 TS 테스트가 보던 것을 아무도 안 보게 된다 | 1.2·1.3의 표를 지시서 B의 입력으로 주고, 검증자가 삭제 목록과 맞춘다. 표의 짝은 이름으로 맞춘 것이라 "약함"이 섞여 있을 수 있다 [inferred] |
| 이름 바꾸기 중에 시험 자료의 값이 바뀐다 | `golden_hashes.txt`의 `data` 줄(`5ec8768d…`)이 그대로다 |
| 생성기를 고치다 출하 자료가 바뀐다 | 데이터 판, 리플레이 5건, `catalog-notes.json`이 그대로다(4.2) |
| JSON을 옮기며 내용이 바뀐다(줄 끝, 정렬) | `git mv`만 쓴다. `git diff -M --stat`에서 100% rename |
| 스냅숏이 TS와 같다는 확인 없이 적힌다 | 스냅숏을 적는 커밋에 TS 비교가 아직 있고 통과한다. 검증자가 그 커밋에서 그 테스트를 돈다 |
| 사본 둘을 같은 `CARGO_TARGET_DIR`로 지으면 뒤 사본이 앞 사본의 산출물을 그대로 쓴다 | 전후 WASM 크기를 잴 때 대상 폴더를 따로 쓴다 [measured: 이 계획에서 한 번 틀린 값을 얻었다] |
| engines의 글자 검사가 `FIXED`라는 흔한 낱말에 걸린다 | 검사 범위를 `crates/wasm/src`, `crates/replay/src`로 좁힌다. 지금 두 폴더에 그 낱말은 없다 [measured: grep] |
| e2e가 113건이 아닐 수 있다 | `e2e/*.spec.ts`의 `test(`는 112곳이다 [measured]. 건수는 A 전에 한 번 돌려 적는다(이 계획에서는 돌리지 않았다) |

## 6. 부록 — 실측 기록

공통: 79b1a24의 `git archive` 사본, 지시서의 환경 변수. 기준은 `cargo test -p rules-core` 126개 통과(단위 97, `determinism` 5, `golden` 1, `parity` 17, `replay` 6).

- **6-A (가)의 값**: `DEMO`가 `CATALOG`의 값을 가리키게 한 사본에서 `cargo test -p rules-core --no-fail-fast` → 13개 실패(단위 7, `determinism` 1, `golden` 1, `parity` 4). 이름과 까닭은 2.2. 이때 `core_hashes`의 `data` 줄이 `e5daf794…1a9c`였다: 데이터 판이 `CATALOG` 정규 바이트의 해시라는 확인이다.
- **6-B 가르기**: `SCENARIOS`·`WX`·`MAPS`를 새 모듈로 옮기고 `CATALOG`와 `DEMO`가 이름으로 가리키게 한 사본에서 `rules-replay hash`를 5건에 돌렸다 → 모두 읽혔고(데이터 판 일치) 끝 해시가 파일의 `endHash`와 같았다(`17f8e039…`, `c17d9e42…`, `87dd9478…`, `ef44f1fa…`, `4ae21a79…`). `tests/golden.rs`도 통과.
- **6-C 탐침과 WASM**: 기준 WASM 749,560바이트(gzip -9 233,527)에 데모에만 있는 글("사단 직할, 편제 12대")이 1건 있다. 6-B에 더해 `core_hashes_of(data)`를 만들고 WASM이 `SHIPPED`를 넘기게 한 사본은 744,327바이트(233,367), 그 글 0건, `tests/golden.rs` 통과. `DEMO`와 `auto_setup`·`deployed`는 `pub`으로 남아 있었다: 부르지 않으면 링커가 뺀다.
- **하지 않은 것**: e2e, `npm run engines` 전체, vitest(TS 쪽 대체 테스트의 시제품), `CATALOG`가 전장을 스스로 갖는 꼴과 `data_fixed.rs`로 굳힌 꼴 그대로의 빌드(6-B·6-C는 그와 값이 같은 다른 꼴이다), `balance.rs` 읽기.
