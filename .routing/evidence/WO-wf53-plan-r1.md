# WO-wf53-plan-r1 — #53 「M2: 부대 카탈로그와 교리 프로필 교체」 구현 계획

- 과제 성격: 웹 브라우저 역사·군사 교육 게임 「사단 지휘소」(육각 격자 워게임 웹앱)의 소프트웨어 설계. 아래의 군사 용어는 모두 게임 규칙과 역사 고증 자료다.
- 기준 커밋: `80bb064`(worktree `WO-wf53-plan-r1`, 깨끗한 상태). 저장소 파일은 하나도 바꾸지 않았다.
- 근거 표기: `파일:줄` 또는 `#이슈`. 그 밖의 주장에는 **[measured]**(이번에 직접 실행·집계), **[inferred]**(코드·문서를 읽고 추론), **[guess]**(근거가 약한 제안)를 붙였다.
- 실험 자리: `/tmp/wf53-plan/`(임시). `dump.ts`가 `scripts/stat-table.ts`의 `compute()`/`grade()`를 Node 24.21로 직접 돌려 `cells.json`을 만들었고, `exp/`는 HEAD 사본에 새 값을 넣어 본 것이다.

## 0. 먼저 읽을 것

1. **권장 설계 한 줄**: 데모 자료(`src/engine/data/nations.json`, 코어 `DEMO`)는 그대로 두고, 같은 생성기로 **출하용 데이터셋 하나를 더** 만든 뒤 출하 경로(`crates/wasm`, `crates/replay`, 고정 리플레이)만 그것으로 바꾼다. 근거(출처·등급)는 코어 밖 생성 JSON에 둔다. 교리 프로필은 코어 `DataSet`에 넣되 `crate::ai` 안에서만 읽히게 한다.
2. **바뀌는 값**: 부대 칸 570개(38종 × 15열) 가운데 **66칸**, 부대 31종이 바뀐다. 진영 성향값은 3칸(rok supply, kpa night, kpa mtnf)이 바뀐다 [measured].
3. **수용 기준 3 판정**: 화면 컴포넌트를 고치지 않고 **부분적으로만** 채워진다. 출처·등급·추정 표시는 지금 계약(`Stat.sources`, `Stat.estimated`)으로 된다. 그러나 도감에 보이는 280칸 가운데 **225칸(80%)이 게임 규칙 값**이라 지금 화면에서는 붉은 "출처 미확인" 배지로 보이고, `cost`·`cap`은 계약상 출처를 담지 못한다(열린 질문 Q2~Q4).
4. **지시서 4개**(A 생성기·근거 → B 교리 구조 → C 출하 데이터셋 전환 → D 도감 출처). 경계마다 다섯 검사가 통과한다.
5. **실행하지 못한 것**: 이 셸에는 C 링커가 없어(`error: linker 'cc' not found`, `/tmp/wf53-plan/cargo-test.log`) **Rust 테스트를 한 번도 돌리지 못했다** [measured]. 그래서 WASM 산출물이 필요한 `src/api/**` vitest와 e2e도 실측하지 못했다. Rust·`src/api`·e2e 쪽 목록은 읽어서 만든 것이다 [inferred]. 실측한 것은 `src/engine`·`src/research` vitest뿐이다(§2.3).

---

## 1. design_note

### 1.1 data_shape

#### (a) 지금의 모양

- 코어 자료는 `DataSet { nations, scenarios, wx, maps }` 하나다(`crates/core/src/data.rs:9-17`). 규칙 함수는 자료를 인자로 받고 `DEMO`를 직접 읽지 않는다(`crates/core/src/data.rs:1`). 그래서 코어에 데이터셋을 둘 둘 수 있다 [inferred].
- `DEMO`는 `scripts/gen-core-data.mjs`가 `src/engine/data/*.json`에서 만든 `crates/core/src/data_demo.rs`다. `--check`가 engines 검사에 들어 있다(`scripts/engines.sh:17`).
- 데이터 판은 `DataSet` 정규 바이트의 SHA-256이다(`crates/replay/src/lib.rs:52-57`). 이름·설명 문구도 `DataSet`에 있어 문구만 고쳐도 판이 바뀐다 [inferred].
- 도감 응답은 `src/api/core/data.ts:31`의 `stat()`이 모든 값을 `estimated: false, sources: []`로 만든다. `rok-reg`의 병력에만 가짜 출처를 덧씌운다(`src/api/fake/data.ts:23-31`).

#### (b) 새 모양: 진영 → 시점별 편제 → 부대

생성물 둘. 손으로 쓰는 파일은 **입력**뿐이다.

**① 코어 자료** `crates/core/src/data_catalog.rs`(이름은 구현자 재량, 아래에서는 `CATALOG`)
- `UnitItem`·`Nation` 구조체는 그대로 쓴다(`crates/core/src/types.rs:63`, `:93`). 지도·시나리오·날씨는 `DEMO`의 것을 그대로 가리킨다(`DataSet { nations: …, doctrine: …, ..DEMO }`) [inferred].
- 코어는 "시점"을 모른다. 첫 출시는 진영마다 기준 시점 하나다(PRD 3장, #11). 변화 시점 부대는 지금처럼 같은 목록의 항목이다.

**② 근거 JSON** `src/api/core/catalog-notes.json`(생성·커밋)

```jsonc
{
  "factions": {
    "kpa": {
      "periods": [                       // 첫 출시는 원소 하나
        { "id": "baseline", "label": "1950-06",
          "units": { "reg": { "men": Cell, "sa": Cell, /* 15열 */ "from": null },
                     "…":   { "from": "1951" } } }   // 변화 시점 부대는 from에 연도
      ],
      "traits":   { "night": Cell, "supply": Cell, "stealth": Cell, "mtnf": Cell, "nmove": Cell, "hold": Cell },
      "doctrine": { "night_attack": Cell, "infiltration": Cell, "collapse": Cell,
                    "artillery_delay_min": Cell, "offensive_days": Cell, "discretion": Cell,
                    "guidance": [ { "text": "…", "records": ["kpa-021"] } ] }
    }
  },
  "sources": { "kpa-021": { "grade": "A", "cite": "<source_title>", "page": "<page>" } },
  "summary": { "calc": 0, "rule": { "구조 값": 0, "식 없음": 0, "입력 기록 없음": 0, "게임 규칙 값에서 계산": 0 } }
}
// Cell = { value, status: "calc" | "rule", why?: string, formula?: string,
//          records: string[], estimated: boolean, onlyC: boolean, flags: string[] }
```

- `Cell`은 `scripts/stat-table.ts`의 `Cell`(`key, stat, demo, value, status, formula, used, records, flags, why, alt`)에서 `demo`·`used`·`alt`를 뺀 것이다 [inferred].
- `sources`는 기록 파일(`docs/research/data/{rok,kpa,pva,ija}.records.json`)의 `grade`, `source_title`, `page`에서 온다. 이것이 `GameApi`의 `Citation { grade, cite, page }`(`src/api/types.ts:368-397`)로 그대로 간다.
- `summary`는 수용 기준 1의 "게임 규칙 값 개수"다. 손으로 적지 않고 생성기가 센다.

#### (c) 결과표 열 → 카탈로그 필드 대응표

| 결과표 열(`Cell.stat`) | 코어 `UnitItem` | `GameApi` `UnitType` | 근거 표시 |
|---|---|---|---|
| `men` | `men: i32` | `stats.strength` | `Stat.sources` |
| `sa` | `sa: Fx` | `stats.softAttack`(경계에서 ×100, `crates/wasm/src/data.rs:46`) | `Stat.sources` |
| `ha` | `ha: Fx` | `stats.hardAttack` | `Stat.sources` |
| `df` | `df: Fx` | `stats.defense` | `Stat.sources` |
| `mv` | `mv` | `stats.mobility` | `Stat.sources` |
| `spot` | `spot: i32` | `stats.detection` | `Stat.sources`(38칸 모두 "식 없음") |
| `rng` | `rng: i32` | `stats.range` | `Stat.sources` |
| `ammo` | `ammo` | `stats.ammo`(0이면 `null`) | `Stat.sources` |
| `cost` | `cost: i32` | `cost`(plain number) | **담을 자리 없음** |
| `max` | `max: u8` | `cap`(plain number) | **담을 자리 없음** |
| `arm`, `vr`, `vo`, `emp`, `fp` | 같은 이름 | 응답에 없음(내부 값) | 근거 JSON에만 |
| (구조) `id, n, un, t, sz, cnt, d` | 같은 이름 | `id, name, organization, branch, size, units, description` | 수치 아님 |

진영 값: 성향값 6개(`night, supply, stealth, mtnf, nmove, hold`)는 `Nation`의 같은 이름 필드. 행동 매개변수 6개는 새 `Doctrine`(§1.3).

#### (d) 교리 프로필의 모양과 내장 AI 가중치 대응

- 행동 매개변수 6개와 #50의 계산 결과 [measured, `cells.json`의 `grades`]:

| 매개변수 | rok | kpa | pva | ija |
|---|---|---|---|---|
| `night_attack`(등급 0~2) | 비움 | 2 (kpa-021) | 2 (pva-063, pva-064) | 2 (ija-087) |
| `infiltration`(등급 0~2) | 비움 | 2 (kpa-020) | 2 (pva-054, pva-075) | 2 (ija-090) |
| `collapse`(등급 0~2) | 비움 | 비움 | 비움 | 0 (ija-123, ija-125) |
| `artillery_delay_min` | 비움 | 비움 | 비움 | 비움 |
| `offensive_days` | 비움 | 비움 | 비움 | 비움 |
| `discretion` | 비움 | 비움 | 비움 | 비움 |

  24칸 = 계산 7 + 게임 규칙 값 17로 #50의 집계와 같다.
- 지금 내장 AI가 읽는 진영 값은 `nation.night` 하나뿐이다(`crates/core/src/ai/think.rs:113`). `night > NIGHT_STRONG(1.10)`이면 야간 0.75·주간 1.15, `night < NIGHT_WEAK(0.85)`이면 야간 1.15를 문턱에 곱한다(`think.rs:112-122`, `coef.rs:244-248`). 이것은 규칙 쪽 성향값(`combat.rs:50`의 야간 공격력)을 교리 대신 빌려 쓰는 것이다 [inferred].
- **대응 제안** [guess — 새 계수 값을 만들지 않는 최소안]:

| 매개변수 | 내장 AI 가중치 | 비고 |
|---|---|---|
| `night_attack` | `ratio_needed`의 주야 계수. 2 → 야간 `THR_NIGHT_STRONG`·주간 `THR_DAY_STRONG`, 0 → 야간 `THR_NIGHT_WEAK`, 1·비움 → 1 | 있는 계수만 쓴다. `nation.night` 읽기를 대신한다 |
| `infiltration`, `collapse` | **이번에는 걸지 않는다**. 프로필과 지침문에만 담는다 | 후보 자리는 `think.rs:199`(`WAIT_PUSH`)와 `think.rs:146`(`WITHDRAW_*`). 새 계수가 필요하고 균형(#54)에 닿는다 → Q7 |
| 나머지 셋 | 필드만 둔다(네 진영 모두 비움) | 훅 없음 |

- `DEMO`의 교리는 데모 `night`에서 유도한다: rok 0.8 → 0, kpa 0.9 → 1, pva 1.25 → 2, ija 1.05 → 1 [measured: 데모 값]. 그러면 `DEMO`에서 내장 AI의 동작이 바뀌지 않아 TS 엔진과의 대조가 유지된다 [inferred].
- 새 자료에서 달라지는 AI 동작: kpa·ija가 야간 강공 가지에 들어가고(등급 2), rok는 야간 소극 가지에서 빠진다(비움 → 1) [inferred].

#### (e) 외부 AI 지침문

- 같은 생성기가 `(매개변수, 등급)`마다 한 문장을 만들어 `doctrine.guidance`에 넣는다. 문장마다 그 칸의 기록 id가 붙는다. 비운 매개변수는 문장을 만들지 않는다.
- 문장 틀(최대 6 × 3개)은 손으로 쓰는 입력이다. `scripts/stat-table.ts`의 `PARAMS` 등급 척도 옆에 둔다 [guess].
- **지금은 읽는 코드가 없다**. 가짜 외부 AI는 지침문을 쓰지 않는 결정적 함수다(`src/api/fake/commander.ts:66-88`). 실제 외부 AI가 붙을 때 읽는다.

#### (f) 세 가지 목록과 처리

**데모에 있고 조사 근거가 없는 부대** — 15열 가운데 기록에서 나온 칸이 하나도 없는 부대 9종 [measured]:

| 부대 | 붙은 기록 수 | 조사 메모 |
|---|---|---|
| rok/hq | 18 | 본부 수를 말하는 기록 없음(`docs/research/unit-data.md:45`) |
| rok/rec | 3 | "수색중대 존재·정원 A등급 근거 없음"(`docs/research/factions/rok.md:215` 아래) |
| rok/at | 6 | 사단별 중대 수 없음(`unit-data.md:165`) |
| kpa/rec | 5 | 보유 상한 2의 근거 없음(`unit-data.md:347`) |
| pva/hq | 51 | 고유 편제표 근거 얕음(`factions/pva.md:192` 아래) |
| pva/rec | 8 | 위와 같음 |
| pva/eng | 9 | 위와 같음 |
| pva/at | 6 | 전용 대전차 화기 구성 미확인 |
| ija/at | 7 | 1식 47mm 사거리 기록 없음(`factions/ija.md:165` 아래) |

  배속을 "가정"한 부대도 있다(설명 문구에 적혀 있다): rok/h155, pva/a122, pva/kat, ija/tank, kpa/t34.
  **처리**: 38종을 모두 남긴다. 값은 #50의 결과표대로 게임 규칙 값으로 표시한다. 빼면 편성·내장 AI 구매 순서·e2e가 함께 바뀌고 균형(#54)의 일이 된다 → Q6.

**조사에 있고 데모에 없는 부대** — 없다. 기록 555건의 `game_units`가 가리키는 id는 모두 데모의 38종이다(바깥 id 0건, rok 33건은 빈 목록) [measured]. 조사가 데모 부대 단위로 모였기 때문이다. 본문에만 나오는 것(kpa 대전차총 kpa-066, rok 3.5인치 바주카 rok-071, kpa 1952년 정찰대대)은 한 행을 채울 기록이 없다. **처리**: 추가하지 않는다 → Q6.

**"식 없음" 칸** — 52칸 [measured]: 탐지 거리 `spot` 38칸 전부, 방열 시간 `emp` 14칸(포병). **처리**: 데모 값을 게임 규칙 값으로 유지하고 `why: "식 없음"`으로 센다. 값 집합이 그대로여서 관측 거리 반올림 위험이 새로 생기지 않는다(§3).

**기록 없이 "계산"으로 집계된 비용 9칸** [measured, `WO-m2-review-spec-r1.md`와 같음]: rok/rec 3, rok/eng 4, rok/at 4, kpa/rec 3, pva/kat 13, pva/rec 3, pva/eng 3, pva/at 4, ija/at 4. 입력이 모두 게임 규칙 값이다. **처리**: 값과 식은 그대로 두고, 생성기가 `status: "rule", why: "게임 규칙 값에서 계산"`으로 표시한다. 그래야 수용 기준 1의 "근거가 있거나 게임 규칙 값으로 표시"가 참이 된다.

### 1.2 state_owners

| 무엇 | 원본(손으로 쓴다) | 생성물(커밋한다) |
|---|---|---|
| 식과 계수 | `scripts/stat-table.ts`, `docs/research/stat-formulas.md` | — |
| 식의 입력 | `docs/research/data/stat-inputs.json` | — |
| 기록(출처·등급) | `docs/research/data/*.records.json` | — |
| 구조·이름·게임 규칙 값 | `src/engine/data/nations.json`(지금 `stat-table.ts`의 `load()`가 읽는 그대로) | — |
| 새 설명 문구·지침문 틀 | 작은 덮어쓰기 표 하나(새 파일, 문장마다 기록 id) | — |
| 코어 자료 | — | `crates/core/src/data_demo.rs`, `data_catalog.rs` |
| 근거 | — | `src/api/core/catalog-notes.json` |
| 고정 리플레이 | — | `crates/replay/fixtures/*.json` |

- **원본은 값마다 하나다**. 능력치는 `stat-inputs.json` + 기록 + 식이고, 식이 없는 칸은 `nations.json`이다. 생성물을 손으로 고치면 `--check`가 engines에서 막는다.
- **생성물을 커밋한다**. 지금 `data_demo.rs`도 커밋돼 있고 `--check`로 지킨다(`scripts/engines.sh:17`). Rust 빌드가 Node에 기대지 않게 된다 [inferred].
- **명령 하나**: `npm run data`(새 스크립트) = 생성기 → WASM 빌드 → `cargo run --release -p rules-wasm --example record_replays` → `UPDATE_CORE_FIXTURES=1 npx vitest run src/api/replay.test.ts` → `core_hashes > golden_hashes.txt`. 뒤의 세 단계는 지금도 있는 명령이다(`crates/wasm/examples/record_replays.rs:1-2`, `WO-wf49-implD-r1.json` handoff, `crates/core/tests/golden.rs:2`).
- **판 번호의 원본은 없다**. 데이터 판은 해시라 자료가 바뀌면 저절로 바뀐다(ADR 0001). 사람이 읽는 번호를 따로 두지 않는다 → Q10.
- 생성기는 `.mjs`에서 `stat-table.ts`를 바로 import한다. Node 24.21에서 됐다 [measured]. CI도 Node 24다(`.github/workflows/ci.yml:16`).
- #55가 `src/engine/data/`를 지울 때 `nations.json`은 지우지 않고 `docs/research/data/`로 옮겨야 한다(인계 사항).

### 1.3 boundary

**근거와 설명 문구**
- 근거는 **코어 밖**이다. 규칙에 쓰이지 않고, 코어에 넣으면 인용 오타 하나가 데이터 판을 바꾼다.
- 설명 문구(`d`, `blurb`, `traits`)는 지금처럼 **코어 안**에 둔다(#49 H1: 실행 자료는 코어 `dataJson()` 하나). 문구 수정이 데이터 판을 바꾸는 비용은 남는다(§5.1).

**교리 프로필을 읽는 모듈**
- `crate::ai`만 읽는다. `Doctrine` 형을 `crates/core/src/ai/` 안에 두고 필드를 `pub(in crate::ai)`로 한다. 생성 자료는 `const fn` 생성자로만 값을 넣는다. 다른 모듈이 필드를 읽으면 **컴파일이 실패**한다 [inferred].
- `DataSet`에는 `doctrine: &'static [Doctrine]`(진영 순)로 넣는다. `Nation`에 넣지 않는 까닭: `Nation`은 TS 엔진 자료와 한 필드씩 대조된다(`src/engine/core-fixtures.test.ts:138`의 `data.json`) [inferred].
- 플레이어 명령 쪽(`battle.rs`의 명령 접수, `movement.rs`, `combat.rs`, `support.rs`, `view.rs`)은 `Doctrine`을 볼 수 없다. 자동 검사는 §4.2.
- 지침문은 TS 쪽 생성 JSON에만 있다. 가짜 서버의 명령 처리는 이것을 import하지 않는다(`src/api/boundary.test.ts`의 방식으로 지킨다) [inferred].

**`GameApi` 도감 응답**
- 등급과 출처를 담는다: `Citation.grade`, `Stat.sources`, `Stat.estimated`(`src/api/types.ts:368-397`).
- "C등급만"을 따로 담는 필드는 **없다**. `sources`가 모두 C이면 화면에 C 배지만 보인다(`src/components/units/StatValue.tsx`).
- "게임 규칙 값"을 담는 필드도 **없다**. `sources: []`는 화면에서 `ko.units.unsourced`("출처 미확인") 붉은 배지다.
- `cost`·`cap`은 `Stat`이 아니라 plain number다. `Catalog`에 교리 프로필 필드가 없다.

**판정: 화면 컴포넌트를 고치지 않고 수용 기준 3을 채울 수 있는가** — 부분적으로만.

| 요구 | 컴포넌트 수정 없이 | 근거 |
|---|---|---|
| 능력치에 출처와 등급 | 된다 | `StatValue.tsx`가 `sources`마다 등급 배지·cite·쪽을 그린다 |
| 추정 값 표시 | 된다 | `estimated` → "추정" 배지 |
| C등급만 값을 따로 표시 | C 배지 하나로만 | 표시 대상 4칸: rok/mor 사거리, pva/reg 병력·방어, pva/kat 기동 [measured] |
| 게임 규칙 값 구별 | **안 된다** | 표시 280칸(38 × 8 − 탄약 없음 24) 중 계산 55, 게임 규칙 값 225 [measured]. 225칸이 "출처 미확인"으로 보인다 |
| 비용·상한의 출처 | **안 된다** | 계약에 자리 없음. 비용은 34칸이 계산값이다 [measured] |

표시 열별 [measured]: 병력 계산 15/규칙 23, 대인 7/31, 대장갑 4/34, 방어 10/28, 기동 6/32, 탐지 0/38, 사거리 13/25, 탄약 0/14.

### 1.4 candidates

**C1. 능력치 원본의 위치와 TS 데모 엔진이 새 자료를 읽을지**

| | P1 (권장) 데모는 두고 출하 데이터셋을 더한다 | P2 `nations.json`을 새 값으로 바꾼다 |
|---|---|---|
| TS 엔진·`DEMO` | 옛 값 그대로 | 새 값 |
| M1 오라클(TS↔Rust 대조) | 그대로 통과 | **41개 실패** [measured, §2.3] |
| `stat-formulas.md`의 "데모" 열 | 뜻이 유지된다 | 문서 생성 구간 테스트 실패 [measured]. 열의 뜻이 바뀐다(알려진 한계 5) |
| 코어의 진영 표 | 둘(#55까지) | 하나 |
| #45의 원칙 "규칙 이식과 값 교체를 섞지 않는다" | 지킨다 | 어긴다 |

P1의 비용은 #55까지 진영 표가 둘이라는 것과, `src/api/core/data.test.ts`의 TS 오라클 비교를 걷어내야 한다는 것이다(§2.2).

**C2. 근거의 위치**
- N1(권장) 코어 밖 생성 JSON. `src/api/core/data.ts`가 `Stat.sources`를 채운다.
- N2 코어 `DataSet` 안. 원본이 하나로 보이지만 WASM이 커지고 인용 수정이 모든 리플레이를 무효로 만든다.
- N3 생성하지 않고 `data.ts`가 실행 때 기록 파일을 읽는다. 기록 555건 전체가 번들에 들어간다.

**C3. 교리 가중치 주입**
- A(권장) `DataSet.doctrine`. 데이터 판에 들어가 리플레이가 재현된다.
- B `Setup`으로 주입. `Replay` 형(`GameApi` 계약)을 바꿔야 한다 → 기각.
- C `coef.rs` 상수. 다시 만들 수 없고 진영별 값이 코드에 흩어진다 → 기각.

**C4. 시점별 편제를 어디에 두나**
- T1(권장) 근거 JSON의 `periods[]`에만. 코어는 평평한 목록.
- T2 코어 `Nation`에 시점 축. 첫 출시가 시점 하나(PRD 3장)라 쓰는 곳이 없다.

### 1.5 decomposition

지시서 4개. A → B → C → D 순서다.

| # | 내용 | 실행 동작 | 경계에서 다섯 검사 |
|---|---|---|---|
| **A** | 생성기 확장: `CATALOG` Rust 자료와 `catalog-notes.json`을 만든다. `--check` 확장. 근거 테스트(§4.1). 설명 문구 덮어쓰기 표 | 바뀌지 않음(아무도 `CATALOG`를 쓰지 않는다) | 통과. engines에 새 `--check` |
| **B** | `Doctrine` 형과 `DataSet.doctrine`, `ratio_needed`가 교리를 읽게. `DEMO`의 교리는 `night`에서 유도. 경계 테스트(§4.2) | `DEMO`에서 불변. 다만 `DEMO`의 정규 바이트가 바뀌어 해시가 바뀐다(§2.1) | 통과. 고정 리플레이 5건 재생성(명령) |
| **C** | 출하 경로를 `CATALOG`로: `crates/wasm`, `crates/replay` 테스트, `record_replays`. 고정 리플레이 재생성. vitest·e2e 기대값. 옛 판 거절 테스트. 이슈에 바뀐 기대값 목록 | **바뀐다** | 통과(가장 큰 지시서) |
| **D** | `src/api/core/data.ts`가 근거 JSON으로 `sources`·`estimated`를 채운다. `fake/data.ts`의 가짜 출처 제거. `e2e/units.spec.ts` | 도감 표시만 | 통과 |

- **병렬**: A와 B는 실행 파일이 겹치지 않는다. 다만 둘 다 `scripts/gen-core-data.mjs`를 고친다(B는 `DataSet` 리터럴에 `doctrine`을 더하는 한 곳). 구현자가 하나면 순서대로 한다.
- **공유 가변 상태**: `scripts/gen-core-data.mjs`(A, B), `crates/core/src/{data,types,lib}.rs`(A, B), `crates/replay/fixtures/*.json`(B, C), `crates/core/tests/golden_hashes.txt`(B), `src/api/core/data.ts`(C, D).
- D를 C에 합칠 수 있다. 나눈 까닭은 C가 이미 크고, D는 화면 표시만 건드려 검토가 쉽기 때문이다.
- 구조 변경(B)과 값 변경(C)을 나눈 것은 저장소 규칙("feature changes … structural refactoring separate")에 따른 것이다. B의 검증이 "해시는 바뀌고 점수는 같다"로 뚜렷해진다.

---

## 2. 달라지는 것의 목록

### 2.0 바뀌는 값(66칸 + 3칸) [measured]

| 진영 | 부대: 열 옛 값→새 값 |
|---|---|
| rok | reg men 800→859 · m2 cost 11→10 · h155 cost 15→13 · mor fp 4→3 · rec cost 4→3 · eng cost 5→4 · at cost 3→4 · tank sa 7→17, cost 9→17 |
| kpa | hq men 300→255 · reg men 650→622, sa 9→10, ha 3→4, df 8→7, cost 21→27 · a76 men 450→292, fp 6→3, cost 8→7 · a122 men 450→292, fp 10→6, cost 11→8 · mor men 120→68, rng 11→12, max 2→3, fp 5→3 · su76 men 150→110, sa 7→12, df 5→7, cost 8→11 · t34 vr 25→24, vo 15→12, cost 18→15 · at men 250→226, ha 5→9, cost 3→6 · rec cost 4→3 · eng men 500→333, df 6→5, cost 5→4 |
| pva | reg sa 9→5, df 7→8, cost 18→12 · pack rng 15→16, fp 5→2, cost 6→5 · a76 fp 6→3, cost 8→7 · kat cost 12→13 · rec cost 4→3 · at cost 3→4 |
| ija | reg men 1100→1099, cost 24→23 · fa75 men 450→540, fp 6→2, cost 8→6 · h105 rng 21→22, cost 11→10 · rec men 700→730, sa 5→4, df 4→7, cost 7→4 · tank df 5→6, vr 18→20 · eng df 7→8, cost 6→5 · at cost 3→4 |
| 성향값 | rok supply 0.4→0.18 · kpa night 0.9→1.25 · kpa mtnf 0.6→0.75 |

안 바뀌는 부대 7종: rok/hq, rok/m3, pva/hq, pva/mor, pva/a122, pva/eng, ija/hq.

내장 AI 편성(크레딧 100) [measured, `ai_pick` 모사]: rok 수색 1→2 · kpa 보병연대 3→2, a122·su76 추가, 공병 빠짐 · pva a76 1→2, a122 추가 · ija 대전차 빠지고 전차·공병 추가. 표준 편성 비용은 97~99가 된다.

### 2.1 기준 해시와 고정 리플레이

| 파일:줄 | 지금 값 | 언제 | 이유 |
|---|---|---|---|
| `crates/core/tests/golden_hashes.txt:3` | `data 50eb1132…` | B | `DataSet`에 `doctrine`이 더해져 `DEMO`의 정규 바이트가 바뀐다 |
| `golden_hashes.txt:9-11` `battle.*` | `5c7c4ede…` 등 | B (실행에서 확인) | 상태 해시는 저장 바이트의 해시이고(`battle.rs:272-275`) 저장 머리에 자료 해시가 있다(`save.rs:47`) [inferred] |
| `golden_hashes.txt:12-14` `view.*` | — | B (실행에서 확인) | 보기 JSON에 자료 해시가 없으면 그대로다 |
| `crates/replay/fixtures/replay-{dabu,baek,hoeng,orders,served}-core-2.json` | `dataVersion 50eb1132…df7`, 각 `endHash` | B와 C | B: 자료 해시만 바뀐다(점수는 같아야 한다). C: 내용이 바뀐다 |
| `src/api/replay.test.ts:130` | `3376e15b…b6f8` | B와 C | dabu 고정 기록의 끝 해시 리터럴 |
| `golden_hashes.txt`의 나머지(fx, rng, hex, weather, deploy) | — | 안 바뀜 | P1에서 `DEMO`의 진영 값은 그대로 [inferred] |

재생성 명령: 넷은 `record_replays` 예제, `replay-served`는 `UPDATE_CORE_FIXTURES=1 npx vitest run src/api/replay.test.ts`(`WO-wf49-implD-r1.json`).

### 2.2 값에 기대는 테스트(C에서 바뀐다)

**Rust** [inferred — 실행하지 못했다]

| 파일:줄 | 지금 값 | 이유 |
|---|---|---|
| `crates/wasm/src/data.rs:4,15,24,62,63`, `lib.rs:17`, `live.rs`, `replay.rs` | `DEMO` | 출하 데이터셋으로 바꾸는 자리(소스) |
| `crates/wasm/tests/versions.rs:7` | `data_version(&DEMO)` | 출하 데이터셋의 해시 |
| `crates/wasm/tests/live.rs:157-177` | 483분 799, 484분 ≥800, 490분에 점수 | 북한군 보병연대 병력·방어가 바뀐다 |
| `crates/wasm/tests/live.rs:153-154` | 유령 표지 `(26,11)` 20분, `(27,11)` 22분 | 전투 흐름에 기댄다(실행에서 확인) |
| `crates/wasm/tests/replay.rs:12-14,145,147` | 고정 기록 셋, 판 문자열 | 재생성한 기록 |
| `crates/replay/tests/parse.rs:11-12,28,46-57,200-218` | `DEMO` 9곳, 길이 90·2160 | 기록이 출하 데이터셋으로 만들어진다. `:218`의 `reg.max ≤ regs.len()` 검사는 새 자료에도 걸어야 한다 |
| `crates/core/tests/{parity,determinism,replay}.rs`, `crates/core/src/tests/*` | `DEMO` | **안 바뀜**(P1) |

**vitest**

| 파일:줄 | 지금 값 | 이유 |
|---|---|---|
| `src/api/core/data.test.ts:41-51` | 도감 = TS 엔진 자료 | 오라클이 데모다. 새 오라클은 근거 JSON(§4.1) |
| `src/api/core/data.test.ts:63-97` | `aiPick`·편성·배치를 TS 엔진과 비교 | 비용·상한이 달라 어긋난다. 같은 대조는 코어의 `deploy.json` 대조 자료가 `DEMO`로 계속 한다 [inferred] → 이 비교는 지운다 |
| `src/api/core/data.test.ts:53-60`, `src/api/fake/data.ts:23-31` | `rok-reg` 병력의 가짜 출처 `["A","C"]` | D에서 진짜 출처로 대체 |
| `src/api/fake/seed.test.ts:20-21` | 점수 8:3, 손실 `[533, 654]` | past-1은 읽을 때 실제로 돈다 |
| `src/api/replayScore.test.ts:16-24` | 60·90·1230분, 점수 0→1, 3 중 2 | baek 고정 기록의 흐름 |
| `src/api/replay.test.ts:60,74,116-117,127-131` | 기록 파일 이름, 끝 해시 | 재생성 |
| `src/api/fake/server.test.ts:44` | 주석 "108" | 새 비용으로 81+14+8+15=118. 여전히 100을 넘어 테스트 뜻은 유지 [inferred] |
| `src/api/fake/server.test.ts:54` | rok 편성(130) | 새 비용 54+30+13+6=103 ≤ 130. 유지 [inferred] |
| `src/api/fake/engineSim.ts:63`과 그 테스트들 | `demo-data-1`, TS 엔진 값 | TS 대역은 데모 값으로 돈다. 도감 값과 어긋나는 테스트가 있는지 **실행에서 확인** |
| `src/engine/**`, `src/research/stat-table.test.ts` | — | **안 바뀜**(P1) |

**e2e** [inferred — 실행하지 못했다. 새 값은 실행에서 확인]

| 파일:줄 | 지금 값 | 이유 |
|---|---|---|
| `e2e/army.spec.ts:68-83` | 북한군 보병연대 3 + T-34 + 76mm 2 → 남은 3 | 새 비용 81+15+14=110 > 100. **시나리오를 다시 짜야 한다** |
| `e2e/army.spec.ts:9-10` | 주석의 비용·상한 | 비용이 바뀐다 |
| `e2e/army.spec.ts:109` | "25"(130−105) | 편성 비용이 바뀐다 |
| `e2e/army.spec.ts:165-` | 리그전 표준 편성 | 구성이 바뀐다 |
| `e2e/army.spec.ts:237` | "93" | M3 비용 7 그대로 → 유지 예상 |
| `e2e/results.spec.ts:9,28-29` | 533/654, 8:3 | past-1 |
| `e2e/replay.spec.ts:62` | `["3","8"]` | past-1 |
| `e2e/scenarios.spec.ts:142-144` | 130→112 | 국군 보병연대 18 그대로 → 유지 예상 |
| `e2e/catch-up.spec.ts:9-10` | 국군 130 편성의 부대 이름 목록 | 대전차포중대 2→1 [measured] |
| `e2e/units.spec.ts:9-17,41` | `rok-reg` 병력 가짜 출처 2건, 대인 "출처 미확인" | D. 병력은 rok-003 하나가 된다 [measured] |
| `e2e/units.spec.ts:34,76` | 사단 본부 설명 문구, "76mm 포병대대 (ZiS-3)" | 이름·그 문구는 그대로 → 유지 예상 |
| `e2e/battle.spec.ts:161-169` | (22,13) 이동 뒤 15초 안에 적 표지 | 흐름에 기댄다 |
| `e2e/deploy.spec.ts`, `roster.spec.ts`, `lobby.spec.ts:50` | — | 편성 구성에 기댈 수 있다 |
| `e2e/wasm.spec.ts:33`, `e2e/replay.spec.ts:122` | `core-2` | 규칙 판을 올리지 않으면 유지(Q9) |

수용 기준 5에 따라 C의 구현자가 실제로 고친 e2e 기대값 목록을 #53에 댓글로 남긴다.

### 2.3 P2였다면 깨지는 것 — P1을 권하는 실측 근거 [measured]

사본의 `nations.json`에 69칸을 넣고 `src/engine`·`src/research` vitest를 WASM 준비 없이 돌렸다: **41개 실패**, 138개 통과.

| 파일 | 실패 | 내용 |
|---|---|---|
| `src/engine/rules.test.ts` | 23 | `aiPick` 11, `autoDeploy` 12 |
| `src/engine/parity.test.ts` | 12 | 시작 상태 3, 수동 명령 2, AI 대 AI 6, 야간 1 |
| `src/engine/core-fixtures.test.ts` | 4 | `data.json`, `move.json`, `combat.json`, `deploy.json` |
| `src/engine/data.test.ts` | 1 | 편제표 = 데모의 `WG.NATIONS` |
| `src/research/stat-table.test.ts` | 1 | 문서의 생성 구간 = 스크립트 출력 |

재생성한 `data_demo.rs`는 33줄이 달랐다. Rust 쪽(`parity.rs`와 대조 자료 11개)은 돌리지 못했지만 같은 대조 자료를 읽으므로 함께 깨진다 [inferred].

### 2.4 `stats.long.test.ts`와 TS 대조 자료

- `src/engine/stats.long.test.ts`는 `STATS_OUT`이 있을 때만 돈다(CI 밖, `:1-5`). TS 엔진과 코어의 `ai_battles` 예제(`DEMO`)를 견준다. P1에서는 양쪽 모두 데모 값이라 **그대로 유효**하다 [inferred].
- `crates/core/tests/fixtures/*.json`(TS가 만든 대조 자료 11개)도 P1에서는 건드리지 않는다.
- 새 값으로 통계를 다시 뽑고 싶으면 `ai_battles`에 데이터셋 인자가 필요하다. TS 쪽 짝이 없으므로 #54의 일이다.

### 2.5 예전 판 리플레이의 동작(수용 기준 4)

- 지금도 정해져 있다: 규칙 판이 다르면 `ParseError::RuleVersion`, 자료 해시가 다르면 `ParseError::DataVersion`(`crates/replay/src/lib.rs:59-67`). API는 `["unavailable", "version"]`으로 거절한다(`src/api/replay.test.ts:116-117`).
- **정할 것**: "옛 데이터 판의 리플레이는 열리지 않고 `version` 까닭으로 거절된다. 옮겨 주는 도구는 없다." 아직 출시 전이라 사용자 기록이 없다 [inferred].
- 테스트: 옛 `DEMO` 해시 `50eb1132…df7`을 `dataVersion`으로 넣은 기록이 거절되는 한 줄을 `replay.test.ts:117` 옆에 더한다. 파일을 따로 남기지 않는다.
- 문서: ADR 0001이나 `docs/checks/m2.md`에 한 문장, #53 댓글에 새 해시.

### 2.6 낡아지는 문서(값만)

`docs/checks/m2.md:15`(판 문자열), ADR 0001의 값 범위 표와 "편제 전부 14,060명"(새 값 14,351) [measured], `src/components/lobby/rules.ts:22`의 주석 "표준 편성(98~100크레딧)"(새 값 97~99 — 화면 파일이라 이 계획에서는 손대지 않는다), `stat-formulas.md`의 알려진 한계 5(P1이면 그대로 참).

---

## 3. 값의 위험

| 위험 | 지금 상태 | 막는 방법 |
|---|---|---|
| 비정수 | 비정수는 `vr`·`vo`뿐이고 모두 1/100 단위(2.4, 3.5, 4.5) [measured] | 생성기의 `int()`가 비정수면 던지고 `centi()`가 1/100만 받는다(`scripts/gen-core-data.mjs`). 그대로 쓴다 |
| 보유 상한 `max` | 전부 정수. kpa/mor 2→3(`max.tubes` = 3×6/6) [measured] | `max.tubes`에 정수 보정이 없다(`scripts/stat-table.ts:110`, `WO-m2-review-spec-r1.md`). 입력이 바뀌어 비정수가 되면 생성이 실패한다. 식을 고르는 것은 사용자 몫 |
| 연대 이름 색인 | `reg`의 `max`는 3, `regs`는 3개 [measured] | `build_roster`가 `n.regs[i]`를 색인한다(`crates/core/src/deploy.rs:47`). `max > regs.len()`이면 패닉 → 생성기에서 검사 |
| 0 나눗셈 | `df` 최소 2(ija/fa75), `men` 최소 68(kpa/mor), `sa` 최소 1 [measured] | 전투비는 `attack / defense.max(D_MIN)`(`combat.rs:75`). 생성기에서 `men ≥ 1`, `df > 0`, 본부 밖 `cost ≥ 1` 검사 |
| 비용 0 | 본부 4종만 0 [measured] | 위 검사 |
| 관측 거리 x.5 반올림 | `spot` 값 집합 {2, 3, 6} 그대로(38칸 모두 "식 없음") [measured] | 경계 곱은 0.5만 든 곱이라 `Fx`에서 정확하다(`WO-wf47-plan-r1.md:556`). 새 위험 없음 |
| 전투비 상한 | `sa` 최대 7→17(rok/tank) [measured] | `pow09`가 [2^-16, 2^16]로 자르고 중간값이 i128이라 넘치지 않는다 [inferred]. ADR의 범위 표만 낡는다 |
| 경계의 1/100 | `hundredths()`가 정확한지 `crates/wasm/tests/data.rs:14-27`이 지킨다 | 새 자료에도 같은 테스트 |

**균형이 흔들릴 조짐**(적기만 한다. #54의 일) [measured]
- kpa: 보병연대 비용 21→27. 크레딧 100에서 연대 2개만 산다.
- pva: 전 편제 구매 비용 123→101. 크레딧 100으로 거의 전부 산다. 130에서는 29가 남는다.
- rok/tank: 대인 7→17, 비용 9→17.
- 포병 화력 `fp`가 여럿 반 이하로 줄었다(kpa/a76 6→3, pva/pack 5→2, ija/fa75 6→2).
- rok supply 0.4→0.18(기록 rok-041 하나). 진영 특징 문구 "포병 탄약 보충이 빠르다"와 **반대**가 된다(Q8).
- kpa night 1.25, mtnf 0.75로 pva와 같아진다. pva의 특징 문구("야간 공격력 +25%")가 더는 pva만의 것이 아니다.
- 전 편제 병력: rok 11,310→11,841, kpa 9,100→8,062, pva 11,010 그대로, ija 14,060→14,351.

---

## 4. 검증 계획

### 4.1 수용 기준 → 검사

| 수용 기준(#53) | 검사 | 지시서 |
|---|---|---|
| ① 모든 수치에 근거, 게임 규칙 값 표시와 개수 | vitest `src/research/catalog.test.ts`(새 파일, 아래) | A |
| ② 교리 프로필이 플레이어 명령 접수·판정에 안 쓰임 | §4.2의 세 겹 | B |
| ③ 도감에 출처·등급, C등급만 값 따로 표시 | vitest: `coreData().catalog`의 `sources`가 근거 JSON과 같다. e2e `units.spec.ts`: 출처 있는 칸, C등급만 칸(`pva-reg` 병력), 출처 없는 칸 하나씩 | D |
| ④ 데이터 판이 올랐고 예전 판 리플레이 동작이 정해짐 | `versions().data` ≠ `50eb1132…`, 옛 해시 기록 거절(§2.5) | C |
| ⑤ 다섯 검사, 고친 e2e 기대값 목록을 이슈에 | `.routing/repo_checks.json`의 다섯 명령. 댓글은 검토자가 확인 | A~D 각각 |

**"모든 수치에 근거가 있다"의 자동 테스트 모양**(`catalog.test.ts`)
1. 모든 칸(부대 38 × 15 + 성향값 24 + 행동 매개변수 24 = 618칸)이 `status: "calc"` 또는 `"rule"`이다.
2. `calc`이면 `records`가 비지 않고, id마다 기록 파일에 있으며 등급이 A·B·C다.
3. `rule`이면 `why`가 정해진 넷 가운데 하나다.
4. `summary`의 개수가 칸을 다시 센 값과 같다. 숫자를 테스트에 적지 않는다(값이 바뀔 때 손이 가지 않게).
5. `onlyC`는 "기록이 모두 C"와 같고, `estimated`는 "추정 기록이 하나라도 있음"과 같다.
6. 생성물이 원본과 같다: `node scripts/gen-core-data.mjs --check`(engines).
7. 코어의 값이 근거 JSON의 값과 같다: `coreData().catalog`의 표시 8열·비용·상한을 `catalog-notes.json`의 `value`와 견준다(C 이후). 내부 5열은 6번이 지킨다.
8. 지침문의 문장마다 기록 id가 있다.

지금 기대되는 개수 [measured]: 부대 칸 계산 119 − 9(기록 없는 비용) = 110, 게임 규칙 값 460(구조 값 138, 식 없음 52, 입력 기록 없음 261, 게임 규칙 값에서 계산 9). #50의 380 + 190칸 집계(계산 102 + 17)와 맞는다.

### 4.2 "교리 프로필이 플레이어 명령에 안 쓰인다"의 자동 테스트 모양

1. **컴파일**: `Doctrine`의 필드가 `pub(in crate::ai)`다. `crate::ai` 밖에서 읽는 코드는 빌드되지 않는다.
2. **글자 검사**(engines, `scripts/engines.sh:12`의 금지 구문 grep과 같은 방식): `crates/core/src`에서 `ai/`와 자료 파일을 뺀 곳에 `doctrine`이 나오면 실패. 1번을 누가 `pub`으로 풀었을 때 잡는다.
3. **동작**(Rust 테스트): 교리만 다른 두 `DataSet`으로 같은 입력열을 돌린다.
   - 양측 지휘 방식 `Manual`, 명령 종류 전부(이동·공격·사격·정찰대·정지·매복)가 든 입력열, 야간을 지나는 길이 → **저장 바이트의 본문(머리의 자료 해시 뒤)과 사건 목록이 같다**.
   - 대조군: 같은 설정에서 지휘 방식만 `Builtin` → 본문이 **다르다**. 이것이 없으면 테스트가 헛돈다.
4. TS 쪽: 가짜 서버의 명령 처리 모듈이 지침문을 import하지 않는다(`src/api/boundary.test.ts`에 한 줄).

### 4.3 지시서별 검사

- **A**: 대상 테스트 `catalog.test.ts`, `stat-table.test.ts`. 끝에 다섯 검사 한 번.
- **B**: 대상 테스트는 `crates/core`의 AI·parity·determinism과 §4.2. 확인할 불변: 고정 리플레이를 다시 만들었을 때 **끝 해시는 바뀌고 점수·손실은 같다**(`seed.test.ts:20-21`, `replayScore.test.ts`가 손대지 않고 통과).
- **C**: 대상 테스트는 `crates/wasm`, `crates/replay`, `src/api`. e2e는 고친 파일만 먼저, 끝에 전체 한 번. 공유 API·자료가 바뀌므로 끝에는 다섯 검사 전부.
- **D**: `src/api/core/data.test.ts`, `e2e/units.spec.ts`. 끝에 다섯 검사.
- 독립 검토가 필요하다(`.routing/repo_checks.json`의 `require_review: true`).

### 4.4 testing_mode 권고

| 지시서 | 권고 | 까닭 |
|---|---|---|
| A | 테스트 먼저 | 불변식(§4.1의 1~5)이 값보다 먼저 정해진다 |
| B | 테스트 먼저 + 지금 동작 고정 | §4.2의 동작 테스트를 먼저 쓰고, `DEMO`의 점수가 그대로임을 확인 |
| C | 지금 값 고정 뒤 갱신 | 기대값을 §2.2 목록과 견주며 고친다. 목록에 없는 실패는 보고한다 |
| D | 테스트 먼저 | 작다 |

---

## 5. 되돌리기 비싼 결정, 열린 질문, 위험

### 5.1 되돌리기 비싼 결정

1. **근거를 코어 밖에 둔다**. 나중에 코어로 옮기면 데이터 판이 바뀐다.
2. **교리 프로필을 `DataSet`(데이터 판)에 넣는다**. `Setup`으로 옮기려면 `Replay` 계약을 바꿔야 한다.
3. **설명 문구가 코어 안에 남는다**. 오타 수정도 데이터 판을 올리고 고정 리플레이를 다시 만들게 한다. 출시(M3) 전에 다시 정해야 한다.
4. **데이터셋이 둘인 기간(#55까지)**. `DEMO`를 쓰는 테스트와 출하 데이터셋을 쓰는 테스트가 갈린다. #55가 `DEMO`와 TS 대조를 함께 걷어야 한다.
5. **부대 id(`rok-reg` 등)를 그대로 쓴다**. 저장된 편성과 리플레이가 id로 가리킨다.
6. **데이터 판 = 해시**(ADR 0001)를 유지한다. 사람이 읽는 번호를 두지 않는다.

### 5.2 열린 질문

★는 제품 의도가 갈리는 것(사용자 결정). 나머지는 host가 정할 수 있다. 계획은 모두 권장안으로 짰다.

| # | 질문 | 권장안 |
|---|---|---|
| Q1 ★ | 중국군 대대 정원: 850(C등급, pva-009) 대 1000(A등급 연대 3,000 ÷ 3, pva-003, 추정). `conflicts.md`에 권장안이 없다("미정: 사용자 결정 필요") | **850**. 결과표의 주값이고 데모와 같다. 도감에는 C 배지만 보인다. 1000이면 방어 8→9가 함께 바뀐다 |
| Q2 ★ | 게임 규칙 값(표시 280칸 중 225칸)이 도감에서 붉은 "출처 미확인"으로 보인다. 계약에 "게임 규칙 값" 자리가 없다 | #53에서는 그대로 두고, `Stat`에 구별 필드를 더하는 일을 **후속 이슈**로. 문구(`ko.units.unsourced`)만 "게임 규칙 값"으로 바꾸는 중간안도 있다(컴포넌트·계약은 안 바뀐다) |
| Q3 ★ | 비용·상한의 출처를 도감에 보일 수 없다(plain number) | #53에서는 근거 JSON과 문서에만. Q2의 후속 이슈에 묶는다 |
| Q4 ★ | "C등급만 값을 따로 표시"를 C 배지 하나로 충족으로 볼 것인가 | 본다(표시 대상 4칸). 별도 문구는 컴포넌트를 고쳐야 한다 |
| Q5 ★ | 변화 시점 부대 7종(이름에 "~": rok/m2·h155·mor·tank, pva/a76·a122·kat)을 "기준 시점 하나" 카탈로그에 남길 것인가 | 남긴다. 이름에 시점이 있고 근거 JSON에 `from`을 적는다. 빼는 것은 #54와 함께 |
| Q6 ★ | 기록이 없는 부대 9종과 배속을 가정한 부대를 남길 것인가, 조사에만 나오는 부대를 더할 것인가 | 38종 그대로. 더하지도 빼지도 않는다 |
| Q7 ★ | `infiltration`·`collapse`를 내장 AI에 걸 것인가 | 이번에는 걸지 않는다. 새 계수가 필요하고 #54의 균형에 닿는다. `night_attack`만 건다 |
| Q8 ★ | 설명·특징 문구를 어디까지 고칠 것인가 | 새 값·기록과 **어긋나는 것만**: rok 특징 "포병 탄약 보충이 빠르다", pva 특징의 pva만이라는 뜻, rok/reg "대대당 약 800명"(새 값 859, 근거 없음), rok/reg "2.36인치"(rok-071은 3.5인치), kpa/su76 "편제 12대"(kpa-073·kpa-100은 16대), kpa/t34 "약 30대"(kpa-014는 대대 13대). 나머지 문구 속 수치는 후속 |
| Q9 | `RULE_VERSION`을 `core-3`으로 올릴 것인가(B에서 AI 코드가 바뀐다) | 올리지 않는다. `DataSet`의 모양이 바뀌어 옛 자료 해시가 새 코드에서 나올 수 없으므로 (규칙 판, 데이터 판) 짝은 여전히 코드를 가린다 [inferred]. 올리면 기록 파일 5개 이름과 `core-2` 리터럴 10여 곳이 바뀐다 |
| Q10 | 사람이 읽는 데이터 판 번호가 필요한가 | 필요 없다(ADR 0001). #53 댓글에 새 해시를 적는다 |
| Q11 ★ | 교리 프로필을 도감에 보일 것인가 | #53에서는 보이지 않는다. `Catalog`에 필드가 없다 |

### 5.3 위험

1. **이 기기에서 Rust 검사를 돌릴 수 없다** [measured, 이 셸]. `cc`가 없어 `cargo test`가 빌드에서 멈춘다. 구현 작업자의 환경에 링커가 있는지 지시 전에 확인해야 한다. 없으면 engines 검사는 CI에서만 확인된다.
2. **`src/api` vitest와 e2e의 새 값을 실측하지 못했다**. §2.2의 e2e 목록은 읽어서 만든 것이라 빠진 것이 있을 수 있다. 특히 전투 흐름에 기대는 `battle.spec.ts`, `deploy.spec.ts`, `roster.spec.ts`.
3. **TS 대역(`engineSim`)이 데모 값으로 남는다**. 도감(코어 자료)과 값이 어긋난다. 대역과 코어를 견주는 테스트가 있으면 C에서 깨진다.
4. **`e2e/army.spec.ts`의 OR-1은 기대값이 아니라 시나리오가 깨진다**(110 > 100). 다시 짜는 것이 화면 동작의 뜻을 바꾸지 않는지 검토가 필요하다.
5. **B에서 `DEMO`의 해시가 한 번, C에서 고정 리플레이가 또 한 번 바뀐다**. B와 C를 한 번에 하면 한 번이지만 구조 변경과 값 변경이 섞인다.
6. **WASM에 진영 표가 둘 들어간다**(#55까지). 크기는 재지 못했다.
7. **근거 JSON이 클라이언트 번들에 들어간다**. 100KB 안팎으로 본다 [guess]. 크면 표시 8열만 남긴다.
8. **값이 다시 바뀔 때 손이 가는 곳은 테스트 기대값이다**. 자료와 고정 리플레이는 명령으로 다시 만들어지지만 §2.2의 리터럴은 사람이 고친다. C에서 목록을 이슈에 남기는 것이 다음 반영의 점검표가 된다.
9. **한국·중국 공간사 값의 B등급**(#45 댓글)은 기록 파일의 `grade`에 이미 들어 있다고 보았다 [inferred: `factions/pva.md`의 "『군사』 논문(B) 재인용뿐"]. 생성기는 등급을 다시 매기지 않는다. A에서 확인한다.
