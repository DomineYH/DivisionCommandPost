# WO-wf61a-plan-r1 — #61 「코어 구조 정리」(항목 A~G) 구현 계획

- 과제 성격: 웹 브라우저 역사·군사 교육 게임 「사단 지휘소」(육각 격자 워게임 웹앱)의 코드 정리. 아래의 군사 용어는 모두 게임 규칙과 공개 역사 고증 자료의 용어다.
- 기준 커밋: `059d485`. 모든 `파일:줄`은 이 커밋의 줄이다(`crates/` 아래 경로는 `core/…`, `wasm/…`로 줄여 쓴다). 저장소 파일은 하나도 바꾸지 않았다.
- 근거 표기: `파일:줄`, **[measured]**(이번에 직접 실행), **[inferred]**(읽고 추론), **[guess]**(근거가 약함).
- 실험 자리: `/tmp/wf61a-plan/`(임시). `src/`는 원본 사본, `exp/`는 시제품이다. `exp/`의 자체 git 커밋은 B `c7f9c98`, A `ae3512d`, C `5c3a00b`, F `05d464d`, E `e3ab870`, G와 잔상 시험 `af7ce58`이다.

## 0. 먼저 읽을 것

1. **A, B, C, E, F, G와 잔상 시험은 모두 시제품을 만들었고, 다 합친 상태에서 값이 바뀌지 않았다** [measured]. `engines.sh` 전체(네이티브·WASM 해시, 고정 리플레이 5건 포함), `golden_hashes.txt`, 출하 해시, 경계 JSON이 원본과 같다. 기대 자료를 다시 만드는 단계는 없다.
2. **권장안**

| 항목 | 할 일 | 크기(시제품) |
|---|---|---|
| A | 지도 칸 번호를 모두 이미 있는 `Hex`(= `u16`)로. 날씨 차례 계산은 `i32`로 | 22파일 +152/−141 |
| B | `Terrain` 열거형을 `Map.ter`에 | 8파일 +50/−29 |
| C | `Grade` 열거형. 자료 파일은 숫자 그대로, `Doctrine::new`가 바꾼다 | 2파일 +37/−10 |
| D | **나누지 않는다**(두 파일 모두 경계가 없다) | 0 |
| E | `Matchup` 구조체 하나로 네 인자를 묶고 함수 다섯을 메서드 셋으로 | 12파일 +71/−81 |
| F | `nations.json` 항목에 `from` 필드 | 3파일 +11/−4 |
| G | 기능 `fixed`로 **컴파일러가 막게** 하고 grep은 지운다. 잔상 사격 시험 1개 추가 | 6파일 +45/−8 |

3. **커밋 순서**: 잔상 시험 → B → A → C → E → F → G. D는 커밋이 없다.
4. **매복 시험은 이미 있다**. 새로 만들지 않는다(8장).
5. **`engines.sh`에는 빈틈이 하나 있다**: 경계 JSON은 네이티브와 WASM끼리만 견주고 옛 값과는 견주지 않는다(`scripts/engines.sh`의 `boundary_hashes` 단계). 양쪽이 함께 바뀌면 통과한다. 그래서 검증 계획에 옛 빌드와의 대조를 넣었다(6.2).
6. **돌리지 못한 것**: `npm run typecheck`·`lint`·`test`·`e2e`. 사본에 `node_modules`가 없었다. F가 고치는 `scripts/stat-table.ts`만 `tsc --strict`로 따로 보았다(오류 0) [measured].

---

## 1. A — 코어의 `usize`(R9)

### 1.1 기준

R9는 「`usize`는 색인 직전에만 쓴다. 계산과 상태에는 `i32`·`u32`·`i64`·`u16`」이다(`docs/adr/0001-determinism-contract.md:67-68`).

> **고친다**: 지도 칸 번호를 `usize`로 저장하거나 주고받는 자리 전부, 그리고 `usize`로 산술하는 날씨 차례.
> **둔다**: `Vec`의 길이·자리 번호, 바이트 수, 오류가 가리키는 자리 번호. 이것들은 그 자체가 색인이다.

한 갈래(칸 번호)를 통째로 바꾸므로 변환이 늘지 않는다 [measured]:

| 코어 src(시험 제외) | 전 | 후 |
|---|---:|---:|
| 색인 `[… as usize]` 밖에 `usize`가 있는 줄 | 105 | 48 |
| `as usize` | 260 | 268 |
| `as Hex`·`as u16` | 11 | 10 |

### 1.2 고칠 자리

아래는 시제품이 바꾼 `059d485`의 줄 전부다(141줄). 굵은 줄이 선언(인자, 필드, 돌려주는 값)이고 나머지는 따라 바뀌는 줄이다.

| 파일 | 줄 |
|---|---|
| `core/src/hex.rs` | **31, 32, 34, 37**, 66, **73, 79**, 84, 101, **109, 110, 114** |
| `core/src/path.rs` | **33, 79**, 80, **86, 89, 103**, **130**, 137, 138, 147, 150, 156, **157**, 158, 162-165, 170, 174, 175 |
| `core/src/units.rs` | 7, **34**, 35 |
| `core/src/combat.rs` | **18**, 43, 58, 68, 85, **86**, 87, 90, **95**, 100, 101, **131**, 155, 163 |
| `core/src/vision.rs` | 20, 28, **32**, 34, **83**, 84, 88, 131 |
| `core/src/support.rs` | 31, 128, 145, 174 |
| `core/src/orders.rs` | 59, 109, 143, 152, 153 |
| `core/src/movement.rs` | 50 |
| `core/src/intake.rs` | 41 |
| `core/src/deploy.rs` | **67**, 68, 69, **77**, 79, **99, 102, 122**, 124, 125, 128, 131, **136**, 139, 147, 164, 165, 167, 182-185, 187, 214, 215, 267, 276 |
| `core/src/ai/mod.rs` | 51, 56, 59, 78, **79**, 84, 87, 88, 89, 99 |
| `core/src/ai/think.rs` | 52, 99, 104, 131, 133, 152, 161, 166, 196, 206 |
| `core/src/probe.rs` | 12, 150, 188 |
| 날씨: `core/src/weather.rs`, `core/src/coef.rs`, `core/src/save.rs` | **23, 28**, 30 / **300** / 75 |
| `wasm/src/data.rs` | **27, 28** |
| 시험: `core/src/tests/dataset.rs`, `…/decisions.rs`, `…/movement.rs` | 92, 94 / 125 / 106 |
| 시험: `core/tests/parity.rs`, `wasm/tests/data.rs` | 158, 164, 165, 186, 265, 268, 298, 360, 370 / 112, 120 |

구현 요령:

- 칸을 훑는 자리는 새 메서드 하나로 모은다: `Map::hexes(&self) -> Range<Hex> { 0..self.n() as Hex }`. `Map::n()`은 길이이므로 `usize`로 둔다.
- 색인이 여러 번 나오는 함수는 입구에서 한 번만 바꾼다. 예: `hex_minutes`의 `let (from, to) = (from as usize, to as usize);`. `hex.rs`의 `dist`·`los`, `combat.rs:43`, `vision.rs:20`, `support.rs:128`도 같다.
- `wasm/src/data.rs:28`은 `Hex::try_from(i).ok().filter(|&i| (i as usize) < m.n()).ok_or("hex")`. 음수, 범위 밖, `i32::MAX`가 전과 같은 `"hex"` 오류를 낸다 [measured, 6.2의 자료 대조].
- 시제품은 `deploy.rs:147`의 클로저 `open`을 함수로 뽑아 `can_place`와 나눠 썼다. 필요한 일은 아니다. **클로저를 그대로 두고 인자만 `Hex`로 바꾸는 쪽이 더 작다** [inferred].

### 1.3 고치지 않을 자리

| 자리 | 까닭 |
|---|---|
| `battle.rs:138-140`, `replay.rs:54,56` | 오류가 가리키는 입력의 자리 번호. 상태가 아니다 |
| `canon.rs:50,90`, `decode.rs:26,32,33` | 바이트 수와 개수. `usize`에는 `Canon`이 없어(`canon.rs:8`) 상태에 들어가면 컴파일되지 않는다 |
| `coef.rs:271` `REC_STANDOFF` | `path.len()`에서 뺀다(`ai/think.rs:88`) |
| `deploy.rs:44,108,113,117,122`(`u`),`196,235` | 부대·목표 `Vec`의 자리 번호. 나머지 연산의 결과가 폭과 무관하다 |
| `view.rs:213` | 슬라이스의 시작 |
| `battle.rs:154,159,162`, `save.rs:73,83,105,109`, `intake.rs:136` | 길이와 견주기 직전의 변환 |
| `weather.rs:56` | 색인 직전 |
| `side as usize`를 변수에 담은 자리(`sight.rs:12`, `view.rs:253`, `save.rs:92`, `vision.rs:40,136`) | 색인용 |
| `wasm/src/replay.rs:19,21`, `names.rs:57,127` | 코어 밖이고 `Vec`의 자리 번호다 |

---

## 2. B — 지형 값

**자리**: `hex.rs:10-11,49` · `deploy.rs:70-72,79,125,139,147,184` · `path.rs:35,38,41,56` · `combat.rs:43,55,61,68,87` · `vision.rs:22,28` · `ai/mod.rs:88` · 시험 `core/tests/parity.rs:371`. `use` 줄은 따로 적지 않았다.

```rust
// types.rs, 기존 canon_enum! 안
/// The digits of `RawMap::ter`.
pub enum Terrain { Plain = 0, Hill = 1, Mountain = 2, River = 3, Sea = 4 }

impl Terrain {
    pub fn is_land(self) -> bool { !matches!(self, Terrain::River | Terrain::Sea) }
}
```

- `ter < 3` → `is_land()`, `ter >= 3` → `!is_land()`, `ter >= 1`·`ter != 0` → `!= Terrain::Plain`, `== 2`·`3`·`4` → 이름.
- 표 색인(`DEF_TER`, `OFF_TER`, `COVER_TER`, `wasm/src/data.rs:83`의 `TERRAIN`)은 `ter as usize`가 그대로 된다.
- `prep_map`(`hex.rs:49`)은 `b'0'`~`b'4'`를 `match`로 바꾸고 그 밖은 패닉한다. 전에는 5~9가 여기를 지나 나중에 표 밖 색인에서 패닉했다. 자료는 모두 0~4라 닿지 않는다 [measured: 지도 셋 모두 준비됨].

**하지 않을 것**: `RawMap.ter: &'static str`(`types.rs:157`)은 문자열로 둔다. 데이터 판의 정규 바이트에 들어간다. 0/1 표시인 `st`, `rd`, `town`도 둔다.

## 3. C — 교리 등급

**자리**: 필드와 생성자 `ai/doctrine.rs:7-15` 이하 · 읽는 곳은 `ai/think.rs:113-118` 하나뿐 · 자료 `data_catalog.rs:81-84`, `data_fixed.rs:83-86` · 시험 `tests/doctrine.rs:16`, `ai/think.rs:271`, `tests/dataset.rs:160-178`(등급의 바이트를 `catalog-notes.json`과 견준다).

권장 **C3**: `canon_enum! { pub enum Grade { Low = 0, Middle = 1, High = 2 } }`. 필드 넷(`night_attack`, `infiltration`, `collapse`, `discretion`)은 `Option<Grade>`, `Doctrine::new`는 지금처럼 `Option<u8>`을 받는다.

```rust
/// The data have grades as numbers. Another number does not compile there: every doctrine is a constant.
const fn grade(x: Option<u8>) -> Option<Grade> {
    match x {
        None => None,
        Some(0) => Some(Grade::Low),
        Some(1) => Some(Grade::Middle),
        Some(2) => Some(Grade::High),
        Some(_) => panic!("a grade is 0, 1 or 2"),
    }
}
```

- 자료에 `Some(3)`을 넣으면 컴파일이 실패한다(E0080) [measured].
- 자료 파일 둘과 생성기는 건드리지 않는다. 이슈가 걱정한 「굳은 시험 자료를 건드린다」가 생기지 않는다.
- `think.rs`의 `match`는 `Some(Grade::High)`, `Some(Grade::Low)`가 된다.

## 4. D — `live.rs`와 `balance.rs`: 나누지 않는다

**2차 보고서의 balance 지적 가운데 이미 고쳐진 것** [measured, 코드로 확인]:

| 지적 | 지금 |
|---|---|
| 크레딧이 이름 없는 쌍 | `Credits` 구조체(`examples/balance/batch.rs:15,22`) |
| 승무패가 `[i64; 3]` | `Results` 구조체(`batch.rs:125`) |
| `round_div(*13, 10)` 중복 | `probe::attacker_credits`(`probe.rs:43`) |
| 구매·배치 중복 | `bought_setup_of`(`batch.rs:36`) |

**남은 것**: 한 파일이 두 문서(균형 표와 검증 기록)를 만든다. 그러나 검증 기록 쪽 `case`(`examples/balance.rs:303`)가 `results`, `shares`, `nation`, `map_name`, `signed`, `median`, `mean`, `tenths`, `percent`, `Cell`을 표와 함께 쓴다. 나누면 공용 모듈이 하나 더 생길 뿐이다. 시험 경계가 있는 부분은 이미 `batch.rs`로 갈라져 있다(`core/tests/balance.rs`).

**`live.rs`(369줄)**: 책임이 하나다(진행 중인 전투 한 판을 JSON 경계에 맞춘다). 시험도 공개 API로만 본다(`wasm/tests/live.rs`). `cols`만 쓰는 `input`(`live.rs:345`)을 `names.rs`로 옮길 수 있으나 약 26줄이 자리를 바꿀 뿐이다.

두 파일은 git 이력이 스쿼시 커밋 하나라, 따로 바뀌어 왔다는 증거도 없다 [measured].

## 5. E·F·G

### 5.1 E — `probe.rs`의 인자 묶음

**자리**: `probe.rs:50`(`auto_setup_of`), `62`(`bought_setup_of`), `75`(`auto_setup`), `80`(`deployed`), `84`(`deployed_of`). `map, nations, seed, commanders`가 다섯 번 되풀이된다.
**부르는 곳**: `probe.rs:196` · `ai/think.rs:243` · `tests/intake.rs:14,106,123` · `tests/doctrine.rs:55` · `tests/decisions.rs:330` · `tests/kit.rs:68` · `core/tests/determinism.rs:24,207` · `core/tests/replay.rs:13` · `core/tests/balance.rs:29` · `replay/tests/parse.rs:50` · `examples/ai_battles.rs:35` · `examples/balance/batch.rs:36`.

```rust
#[derive(Clone, Copy)]
pub struct Matchup {
    pub map: MapId,
    /// Attacker, defender, as in every pair here.
    pub nations: [NationId; 2],
    pub seed: u32,
    pub commanders: [Commander; 2],
}
impl Matchup {
    pub fn auto(self, data: &DataSet, credits: i32) -> Setup;            // auto_setup_of, auto_setup
    pub fn bought(self, data: &DataSet, credits: [i32; 2]) -> Setup;     // bought_setup_of
    pub fn deployed(self, data: &DataSet, picks: [Vec<u8>; 2]) -> Setup; // deployed_of, deployed
}
```

- 본문은 `deployed_of`와 `bought_setup_of`의 것을 그대로 옮긴다. 다섯 함수는 지운다.
- `FIXED`를 고정하던 두 함수가 사라져 `probe.rs`가 `FIXED`를 이름으로 부르지 않는다. 그래서 G에서 `probe.rs`에 `cfg`가 필요 없다.
- `tests/intake.rs`는 같은 준비를 두 번(14, 106) 하므로 `fn setup() -> Setup` 하나로 모은다.
- `probe.rs`는 208줄에서 190줄이 된다. 호출부는 대체로 한 줄이고 셋은 두 줄이 된다.

### 5.2 F — 표시 이름에서 뽑는 연도

**자리**: `scripts/gen-core-data.mjs:132`(정규식), `scripts/stat-table.ts`의 `unitCells`(`!item.n.includes("~")`). 해당 부대는 7개다 [measured]:

| 진영 | 부대 id → `from` |
|---|---|
| `rok` | `m2` → 1950, `h155` → 1952, `mor` → 1951, `tank` → 1951 |
| `pva` | `a76` → 1951, `a122` → 1952, `kat` → 1951 |

권장: `docs/research/data/nations.json`의 이 7개 항목에 `"from": "1951"` 꼴의 문자열 필드를 `n` 바로 뒤에 더한다. 생성기는 `it.from ?? null`, `stat-table.ts`는 `!item.from`을 쓰고 `Item` 형에 `from?: string`을 더한다.

- 생성기는 구조체에 선언된 필드만 코어 자료로 내므로 `data_catalog.rs`와 데이터 판이 그대로다. `gen-core-data.mjs --check` 초록, `stat-table.ts`의 출력 전체가 같다 [measured].
- **줄 번호가 밀린다**: 고치지 말아야 할 특성 문구 `nations.json:590`이 594줄이 된다. 내용은 같다 [measured].

### 5.3 G — 출하 경로 가드

**지금**: `scripts/engines.sh:23`의 grep은 `FIXED|data_fixed`라는 이름만 본다. `probe.rs`에 `FIXED`를 쓰는 함수를 하나 만들고 `wasm/src`에서 불러 보았더니 이 grep은 아무것도 찾지 못했다 [measured].

권장: 기능 플래그로 컴파일러가 막게 한다.

```toml
# crates/core/Cargo.toml
[features]
# The test data `FIXED`. No product crate may ask for it: without it, whatever reaches for these data does not compile.
fixed = []

[dev-dependencies]
# Itself, so that its tests and examples have the feature and what depends on it does not.
rules-core = { path = ".", features = ["fixed"] }
```

- `core/src/lib.rs:12`의 `mod data_fixed;`와 `core/src/data.rs:10`의 `pub use`에 `#[cfg(feature = "fixed")]`를 붙인다. 이 둘이 전부다(E가 먼저일 때).
- `Cargo.lock`에 `rules-core`의 자기 의존 한 줄이 생긴다. 함께 커밋한다.
- `engines.sh:22-26`의 grep을 지우고, wasm32 clippy 줄의 주석에 이 줄이 가드라고 적는다. 교리(doctrine) grep은 그대로 둔다.
- 같은 간접 사용을 넣은 결과: `cargo clippy --workspace --target wasm32-unknown-unknown`이 E0425로 실패한다 [measured].
- **주의**: `cargo clippy --workspace --all-targets`(네이티브)는 그 상태에서도 통과한다 [measured]. 작업 공간 전체에서 기능이 합쳐지기 때문이다. 막는 것은 wasm32 clippy와 `cargo build -p …`이므로 **`engines.sh`의 wasm32 clippy 줄을 지우면 가드도 없어진다**.
- 시험과 예제는 추가 플래그 없이 전과 같은 명령으로 돈다 [measured].

---

## 6. 검증 계획

### 6.1 커밋마다

```bash
# 환경은 지시서의 PATH/링커 설정. engines.sh가 target/release를 직접 부르므로 CARGO_TARGET_DIR은 두지 않거나 "$PWD/target"으로 둔다.
flock /tmp/dcp-heavy.lock cargo clippy -q --workspace --all-targets
flock /tmp/dcp-heavy.lock cargo clippy -q --workspace --target wasm32-unknown-unknown
flock /tmp/dcp-heavy.lock cargo test --workspace
flock /tmp/dcp-heavy.lock cargo run -q --release -p rules-core --example core_hashes fixed | diff - crates/core/tests/golden_hashes.txt
node scripts/gen-core-data.mjs --check
git diff --exit-code 059d485 -- crates/core/tests/golden_hashes.txt crates/core/tests/fixtures crates/replay/fixtures \
  crates/core/src/data_fixed.rs crates/core/src/data_catalog.rs src/api/core/catalog-notes.json
```

마지막 줄이 host 결정 1의 직접 증거다. **`npm run data`는 쓰지 않는다**: 기대 자료를 다시 만든다(`scripts/data.sh`).

### 6.2 A, B 뒤와 마지막에: 옛 빌드와의 대조

원본을 `git archive 059d485 | tar x -C /tmp/<자리>`로 풀어 같은 예제를 빌드한 뒤 견준다.

| 무엇을 | 어떻게 | 시제품 결과 [measured] |
|---|---|---|
| 출하 해시 | `core_hashes`(인자 없음) 출력 `diff` | 같음. `data e5daf794…731a9c` |
| 경계의 전투 JSON | 고정 리플레이 5건마다 `boundary_hashes <파일>` 출력 `diff` | 185줄 같음 |
| 경계의 자료 JSON | 부록 2의 임시 예제 출력 `cmp` | 약 1.15MB 같음 |
| 전투 결과(시험 자료 `FIXED`) | `ai_battles <전장> <공격> <방어> 100 <시드> <끝 시드>`의 1~19열 `cmp` | 같음 |
| 균형 표 | `balance 2` 출력 `cmp` | 245줄 같음 |

### 6.3 마지막에

`.routing/repo_checks.json`의 다섯 검사: `npm run typecheck`, `lint`, `test`, `engines`, `e2e`. `engines`는 G의 마지막 커밋에서 반드시 다시 돌린다.

### 6.4 성능(36시간 한 판, 네이티브 release)

| 조건 [measured] | 판 | 최소 / 중앙 / 최대 | 합 |
|---|---:|---|---:|
| 원본, 한가할 때(부하 2.6~4) | 30 | 216 / 338 / 548 ms | 10,701 ms |
| 원본, 한가할 때 | 15 | 210 / 300 / 505 ms | 4,701 ms |
| B+A, 한가할 때 | 15 | 202 / 294 / 538 ms | 4,753 ms (+1.1%) |
| 원본, 번갈아(부하 12~15) | 9 | 551 / 715 / 1,089 ms | 6,854 ms |
| 전부 합친 것, 번갈아(부하 12~15) | 9 | 524 / 711 / 1,008 ms | 6,627 ms (−3.3%) |

- 나빠졌다는 증거가 없다. 차이는 두 방향으로 나왔고 잡음 수준이다. 마지막 두 줄은 다른 작업이 도는 중에 쟀으므로 절댓값은 쓰지 말고 서로의 비율만 본다.
- 방법: 옛 바이너리와 새 바이너리를 **번갈아** 5회 돌려 판마다 가장 빠른 값을 고르고 합을 견준다(`dabu rok kpa`, `baek pva rok`, `hoeng ija kpa`, 시드 1~3, 20열이 ms). 한 번에 몰아 재면 부하가 결과를 가른다: 몰아 쟀을 때는 새 쪽이 14% 빠르게 나왔고, 증거로 쓰지 않았다.
- 판정선: 합이 5% 넘게 나빠지면 멈추고 보고한다 [guess].

---

## 7. 커밋 순서

한 구현자가 차례로 한다. 커밋마다 6.1이 초록이어야 한다.

| # | 커밋 | 이 자리인 까닭 |
|---|---|---|
| 1 | 잔상 사격 시험 | 동작 변경이 없는 시험. A가 건드리는 길을 먼저 지킨다 |
| 2 | B 지형 열거형 | A와 같은 줄(`deploy.rs:69,79,125,139,147,184`, `combat.rs:43,68,87`, `ai/mod.rs:88`)을 고친다. 뜻을 먼저 이름으로 바꾸면 A는 색인의 형만 바꾸는 기계적 변경이 된다 |
| 3 | A `Hex` | B 다음 |
| 4 | C 등급 열거형 | 독립 |
| 5 | E `Matchup` | G보다 먼저여야 `probe.rs`에 `cfg`가 안 생긴다 |
| 6 | F `from` 필드 | 독립 |
| 7 | G 기능 `fixed` | 가드를 바꾸므로 마지막 |

시제품은 B → A → C → F → E → (G와 잔상 시험) 순서였다. 확인한 범위 [measured]:

- B, B+A, B+A+C: clippy, `rules-core` 시험 132건, 출하·golden 해시.
- F: 생성기 `--check`와 `stat-table.ts` 출력. E: clippy(모든 대상).
- 전부 합친 상태: `engines.sh` 전체와 6.2.
- 잔상 시험: 원본 위에서 따로 통과.

권장 순서 그대로의 중간 상태는 돌려 보지 않았다.

---

## 8. 시험 공백

### 8.1 매복: 이미 있다

`core/src/tests/movement.rs:43` `a_hidden_enemy_in_the_way_is_an_ambush`가 매복 사건, 병력·조직력 손실, 난수 횟수, 행군 정지를 직접 본다. `:73`이 손실 3~7%의 퍼짐을, `:89`가 관측된 적이면 매복이 아님을 본다. `m2.md:349`의 「매복을 직접 보는 시험이 없다」는 지금은 맞지 않다. **새로 만들지 않는다.**

### 8.2 잔상 사격

**코드 길**: `ai/think.rs:57-68`(`artillery`의 끝). 방열을 마쳤고 탄약이 정량에서 0.5 이내(`coef.rs:266`)일 때 12%(`coef.rs:267`)로 뽑는다. 자기 편의 잔상 가운데 `fire_check`(`orders.rs:93`)를 통과하는 것에서 하나를 뽑아 `order_fire(.., false)`를 부르고 `FireOnGhost`를 기록한다.

**닿을 수 있다. 다만 실제 판에서는 거의 닿지 않는다** [measured: 전장 3 × 진영 짝 16 × 자료 2, 96판]:

| 단계 | 횟수 |
|---|---:|
| 방열·정량 탄약으로 이 길에 들어온 결정 | 2,581 |
| 그 가운데 잔상이 하나라도 있던 것 | 776 |
| 그 가운데 **사거리 안**의 잔상이 있던 것 | **1** |
| 실제 사격 | 0 |

0건인 까닭은 탄약이 아니라 **사거리**다. 탄약이 정량인 때는 대체로 적이 아직 먼 때다.

**가장 작은 상태**: 방어측 `a76` 한 부대(`mini`), 잔상 넷(너무 가까운 것, 사거리 안 둘, 너무 먼 것). `think`를 직접 부른다. 기존 `tests/thresholds.rs:103`의 시험은 잔상이 없는 상태의 난수 횟수만 보므로 겹치지 않는다.

**단언**: 시드 1~200마다 상태 전체와 AI 기록이 기대와 같다. 기대값은 난수 규칙(12% 한 번, 통과하면 후보 둘에서 한 번)으로 따로 만든다.

- 통과: 임무 `delay 6, left 5, started false, fpf false, obs false`, 기록 1건, 난수 2회.
- 미통과: 상태는 난수 1회만 달라지고 기록이 없다.
- 두 후보가 모두 한 번 이상 뽑힌다.

시험 코드는 부록 1에 있다. 원본 위에서 통과하고(0.02초), 일부러 넣은 결함 넷(사거리 거르기 제거, `fpf` 뒤집기, 상대 편의 잔상 사용, 12% → 13%)에서 모두 실패했다 [measured].

---

## 9. design_note

**data_shape**

- `Map.ter: Vec<u8>` → `Vec<Terrain>`. 정규 바이트는 같다: 값 없는 열거형은 `repr(u8)` 번호 1바이트, `Vec`는 u32 개수와 원소다(ADR 0001 결정 4). `golden_hashes.txt`의 `hex.*` 줄이 지킨다. `RawMap.ter`(문자열)는 데이터 판에 들어가므로 그대로다.
- `Doctrine`의 등급 넷: `Option<u8>` → `Option<Grade>`. `Option`은 0 또는 1+값이라 바이트가 같다. `tests/dataset.rs:160`과 `data` 해시가 지킨다.
- 칸 번호: 함수 인자와 돌려주는 값, `Defender.idx`, `Heap`이 `Hex`가 된다. 상태(`Unit.idx` 등)는 이미 `Hex`라 바뀌지 않는다.
- `nations.json` 항목에 선택 필드 `from`. 코어 자료에는 나가지 않는다.

**state_owners**: 바뀌지 않는다. 상태는 `State`, 지도는 `Env.map`, 교리 필드는 `crate::ai` 안에서만 읽는다.

**boundary**: 공개 함수의 인자 형이 `usize` → `Hex`로 바뀐다(`dist`, `los`, `ix`, `can_place`, `passable` 등). 코어 밖에서 이것을 부르는 곳은 `wasm/src/data.rs`뿐이다. JS로 나가는 서명은 `i32` 그대로다. `probe`의 공개 함수 넷이 `Matchup`으로 바뀌며 제품은 쓰지 않는다(제품이 쓰는 probe 함수는 `wasm/src/lib.rs:27`의 `core_hashes`뿐).

| 항목 | 후보 | 판정 |
|---|---|---|
| A | A1 기존 별칭 `Hex = u16`(`state.rs:17`)을 끝까지 쓴다 | **권장**. 상태·이웃·목표가 이미 이 형이다 |
| | A2 새 형 `struct Hex(u16)`와 `Index` 구현 | 섞어 쓰기까지 막지만 상태, 해독, 경계를 모두 고친다. 과제보다 크다 |
| | A3 저장 필드만 고치고 함수 인자는 `usize` | 호출마다 변환이 생긴다. host 결정 4가 피하라는 모양 |
| B | B1 열거형 | **권장** |
| | B2 이름 붙은 `u8` 상수 | `< 3` 비교와 빠진 갈래를 컴파일러가 못 본다 |
| C | C3 생성자가 숫자를 바꾼다 | **권장**. 2파일, 자료와 생성기 무변경 |
| | C2 자료 파일에 `Some(High)`를 적는다 | 약 7파일. 굳은 시험 자료와 생성기를 고친다. 얻는 것은 자료의 읽기 쉬움뿐 |
| E | E1 `Matchup` | **권장** |
| | E2 그대로 둔다 | 되풀이가 남고, G에서 `probe.rs`에도 `cfg`를 달아야 한다 |
| F | F1 자료 필드 | **권장** |
| | F2 정규식을 공용 함수로 모은다 | 표시 이름에 기대는 문제가 남는다 |
| G | G2 기능 플래그 | **권장**. 어떤 함수를 거치든 막는다 |
| | G1 grep에 함수 이름을 더한다 | 새 함수가 생길 때마다 샌다 |
| | G2' 기능을 기본으로 켜고 제품이 끈다 | 새 제품 크레이트가 잊으면 샌다 |
| | G3 모듈 가시성 | 통합 시험과 예제가 별도 크레이트라 안 된다 |

---

## 10. 되돌리기 비싼 결정, 열린 질문, 위험

**되돌리기 비싼 결정**: 저장되거나 밖으로 나가는 값이 바뀌지 않으므로 커밋 단위로 되돌릴 수 있다. 다만 `Terrain`과 `Grade`의 **번호는 정규 바이트에 들어간다**. 뒤에 값을 더할 때 순서를 바꾸면 안 된다(기존 `canon_enum!` 형들과 같은 제약).

**열린 질문**(답이 없으면 권장안으로 간다)

1. C를 C3으로 하는가, 이슈의 글이 예상한 대로 자료 파일까지 열거형으로 적는가(C2)? → **C3**.
2. `stat-formulas.md:4`는 원본 `nations.json`을 「바꾸지 않았다」고 적는다. F는 값은 그대로 두고 필드만 더한다. 이 문장을 고치는가? → **두기**. 뜻은 여전히 값에 관한 것이고, 그 문서는 다른 작업이 다룰 수 있다.
3. `m2.md:121,288`은 「`engines`가 이름을 grep으로 본다」고 적는다. G 뒤에는 맞지 않다. → **두기**. M2 시점의 점검 기록이다. 고친다면 `m2.md`를 맡은 작업에서 한 번에 한다.
4. 잔상 사격이 실제 판에서 거의 일어나지 않는다(8.2). 규칙을 손볼 것인가? → **이 과제에서는 하지 않는다**. 규칙 판이 바뀌는 균형 문제이므로 따로 이슈로 둔다.

**위험**

| 위험 | 막는 것 |
|---|---|
| `as Hex`가 큰 수를 말없이 자른다 | 지도는 모두 44×30 = 1,320칸이다. `at`은 범위를, `ix`는 자르기를 먼저 한다. 밖에서 오는 수는 `Hex::try_from`(`wasm/src/data.rs:28`) |
| 동점 처리나 훑는 순서가 바뀐다 | `hexes()`는 전과 같은 오름차순이고 `Heap`의 비교 순서도 같다. golden과 옛 빌드 대조가 본다 |
| 경계 JSON이 네이티브와 WASM에서 함께 바뀐다 | `engines.sh`는 못 잡는다. 6.2로 본다 |
| 제품 크레이트가 `features = ["fixed"]`를 켠다 | 막지 않는다. `Cargo.toml`에 드러나고 주석이 금지한다 |
| wf-61b·wf-61c와의 충돌 | 이 계획은 `docs/checks/`, `src/`, `e2e/`를 건드리지 않는다. 겹칠 수 있는 파일은 `nations.json`과 `stat-table.ts`뿐이다 |

---

## 부록 1. 잔상 사격 시험

`core/src/tests/decisions.rs`의 `d2_builtin_attack_follows_the_ledger` 앞에 둔다. `use`에 `crate::ai::think`, `crate::battle::AiReason`, `crate::rng::Rng`를 더한다.

```rust
/// ai.ts:58-59: a battery with a full load fires on a ghost in its reach in 12 of 100 decisions, wherever the enemy is now.
#[test]
fn d1_builtin_artillery_fires_on_a_ghost_in_reach() {
    let mut b = mini(&[(Defender, "a76", 24, 20)], MANUAL);
    let (near, far) = (hex(24, 10), hex(20, 12));
    let ghosts = [hex(24, 19), near, hex(2, 2), far].map(|idx| Ghost { idx, t: 0 }); // One too close, one too far.
    edit(&mut b, |s| s.ghosts[1] = ghosts.to_vec());
    assert_eq!(b.s.seen[1], [0; 3]);
    let start = b.s.clone();
    let mut shots = [0; 2];
    for seed in 1..=200 {
        b.s = State { rng: Rng::from_seed(seed), ..start.clone() };
        let mut want = b.s.clone();
        let mut orders = vec![];
        if want.rng.chance(Fx::ratio(12, 100)) {
            let k = want.rng.below(2) as usize;
            let idx = [near, far][k];
            shots[k] += 1;
            let (men, hit) = (Fx::ZERO, Default::default());
            want.units[0].mission = Some(Mission { idx, delay: 6, left: 5, started: false, fpf: false, men, obs: false, hit });
            orders.push(AiOrder { minute: 0, unit: 0, reason: AiReason::FireOnGhost, act: AiAct::Fire(idx) });
        }
        think(&b.env, &mut b.s, &mut b.out, 0);
        assert_eq!(b.take_ai_orders(), orders, "seed {seed}");
        assert!(b.s == want, "seed {seed}");
    }
    assert!(shots.iter().all(|&n| n > 0), "{shots:?}");
}
```

## 부록 2. 경계 자료의 대조용 임시 예제

두 사본의 `crates/wasm/examples/data_dump.rs`에 두고 출력을 견준 뒤 지운다. **커밋하지 않는다.**

```rust
use rules_wasm::data::*;
fn main() {
    println!("{}", data_json().unwrap());
    for n in ["rok", "kpa", "pva", "ija"] {
        for c in [40, 100, 130] {
            let picks = ai_pick(n, c).unwrap();
            println!("{n} {c} {picks:?} {}", build_roster_json(n, &picks).unwrap());
            for m in ["dabu", "baek", "hoeng"] { for s in ["attacker", "defender"] {
                println!("{m} {s} {:?} {:?}", auto_deploy(m, s, n, &picks).unwrap(), zone(m, s).unwrap());
                let occ = vec![0; map(m).unwrap().n()];
                let free: Vec<_> = (-2..occ.len() as i32 + 2)
                    .map(|h| can_place(m, s, n, picks[0] as i32, h, &occ).map_err(|_| "err")).collect();
                println!("{free:?}");
            } }
        }
    }
    for m in ["dabu", "baek", "hoeng"] {
        for a in [-1, 0, 57, 311, 70000, i32::MAX] { for b in 0..400 { print!("{:?} ", dist(m, a, b).map_err(|_| "err")); } }
        println!();
    }
}
```
