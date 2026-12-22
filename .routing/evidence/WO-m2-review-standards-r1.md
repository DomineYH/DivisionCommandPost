# M2 통합 브랜치 표준 축 리뷰 (`3659cc4`)

`CLAUDE.md`(Code Quality·Testing Policy), `docs/adr/0001-determinism-contract.md`, `docs/agents/domain.md`(`GLOSSARY.md`), `eslint.config.mjs` 기준으로 검토했다(lint·clippy·`scripts/engines.sh` grep 강제 항목은 제외). 전반적으로 결정성 규약·경계 규칙·테스트 범위는 잘 지켜졌으나 아래 위반과 개선 여지가 있다.

## 확실한 표준 위반

1. **복원 시 과거 시각 검증 누락** — `docs/adr/0001-determinism-contract.md` 결정 4 복원(L73, L286: "지난 일의 시각은 `t`를 넘지 않는다").
   - `crates/core/src/save.rs:132`(`Some(Order::Attack { tid, toward, .. })`)와 `crates/core/src/save.rs:140`(`u.patrol.as_ref().is_none_or(|p| on_map(p.idx) && on_map(p.from))`)에서 `Order::Attack.since`와 `Patrol.t0`를 검사하지 않는다. `save.rs:143`의 `past.contains(t)` 검증에 포함해야 한다.
2. **코어 계산·상태의 `usize` 사용** — `docs/adr/0001-determinism-contract.md` 결정 1 R9(L66–67: "`usize`는 색인 직전에만 쓴다. 계산과 상태에는 `i32`·`u32`·`i64`·`u16`을 쓴다").
   - `crates/core/src/combat.rs:18`(`Defender { idx: usize }`), `crates/core/src/path.rs:86`(`Heap(Vec<(Fx, usize)>)`), `crates/core/src/deploy.rs:99,102,196`(`Deployment.at: Vec<Option<usize>>`, `k % 2`), `crates/core/src/weather.rs:28`(`(START_HOUR as usize / 3 + i) % 8`), `crates/core/src/hex.rs:31,73,79,109`(`at`/`dist`/`los`/`ix`의 `usize` 입출력)가 색인 직전을 넘어 상태·연산 타입으로 쓰인다.
3. **`i128`의 무검사 축소** — `docs/adr/0001-determinism-contract.md` 결정 1 넘침(L45–46: 범위 검사 후 축소, `as` 직접 축소 금지).
   - `crates/core/src/path.rs:23`: `-(-n).div_euclid(self.den) as i32`. `i32::try_from(...).expect(...)`로 좁혀야 한다.
4. **지연 시야 경계 이력 미보존** — `docs/adr/0001-determinism-contract.md` #49(L463: "경계 이력(직전 장부와 그 시각)은 코어 스냅샷과 함께 보존한다: 상태만으로는 되살릴 수 없다").
   - `crates/wasm/src/live.rs:290-292`(`pub fn save(&self) -> Vec<u8> { self.b.save() }`)는 `self.shown`을 빠뜨린 채 코어 바이트만 반환한다(JS 호출자·`restore`도 없어 **Speculative Generality** 성격도 띤다).
5. **용어집 금지어(경미)** — `docs/agents/domain.md:43`, `GLOSSARY.md:23-25`("진영", `_Avoid_: 팀, 국가`).
   - `src/api/core/index.ts:6`: `// 문자열로 받는 이름(전장·진영·국가)`.

## 판단 사항 (기준 냄새·구조 신호)

- **Divergent Change** + `CLAUDE.md` Code Quality(책임·테스트 경계 분리, 300줄 신호):
  - `src/api/fake/fog.ts:20-173` vs `178-194`: 테스트 대역(`fromTruth.ts`) 전용 안개 코드와 운영 경로(`src/api/fake/battle.ts:15`)의 `matchResult`가 공존해 `fog.ts`를 `eslint.config.mjs:8`의 `doubles`로 막지 못한다. `matchResult`를 분리해 `fog.ts`를 테스트 전용으로 묶을 수 있다.
  - `crates/wasm/src/live.rs`(373줄): 실전 실행·지연 시야·입력 로그·API JSON 직렬화가 한 파일에 섞여 있다. `scripts/stat-table.ts`(329줄)도 계산 엔진(`compute`·`grade`)과 Markdown 렌더러(`render*`·`splice`)가 합쳐져 있다.
- **Feature Envy**: `crates/wasm/src/live.rs:135-138`에서 `Reject::PatrolUnavailable`이 네 사유를 뭉뚱그린 탓에 `Live::judge`가 `patrol_range`와 `self.unit(u).patrol`/`.idx`를 직접 읽어 판정을 재실행한다. `Reject`를 `fire_check`처럼 세분화하면 코어로 로직이 모인다.
- **Duplicated Code** & **Speculative Generality**: `crates/core/src/view.rs:361-375`(`Known::note`)와 `crates/wasm/src/live.rs:323-347`(`Live::ai_order`)가 `AiAct` 분해와 `Order::Attack.toward` 조회를 중복 구현한다. 한편 `SideOut::ai`는 `live.rs:74`·`replay.rs:121`에서 버려진다.
- **Primitive Obsession**: 지형 `Map::ter: Vec<u8>`(`0..=4`)이 열거형 없이 `crates/core/src/deploy.rs:69-72,79,125`, `path.rs:38,41,56`, `combat.rs:55,61,87`, `vision.rs:22,28`, `ai/mod.rs:86`에 매직 넘버 비교로 흩어져 있다. `crates/wasm/src/live.rs:45,88,96,182,234`의 빈 문자열 `""` 보초값과 `names.rs:11`의 `type Fail = &'static str`도 같다.
- **Data Clumps**: `crates/core/src/state.rs:129-133`의 `next`·`step_el`·`step_ticks`·`step_min` 네 필드는 항상 함께 갱신·검증된다(형식 판 상승이 따름). `combat.rs`·`movement.rs`·`support.rs`·`ai/` 전반의 `(env, s, out)` 3인자 전달도 반복된다.
- **Mysterious Name**: `crates/core/src/coef.rs:183-184`의 `SHELL_A`, `SHELL_B`는 의미를 드러내지 않으며 `support.rs:105` 한 곳에서만 함께 곱해진다.
