# WO-wf80-plan-r1 보고: 전장마다 시작 시각 (#80)

웹 브라우저 역사·군사 교육 게임 「사단 지휘소」에서 전장(시나리오)마다 전투 시작 시각을 자료로 두고 횡성만 21:00에 시작하게 하는 계획이다. 군사 용어는 게임 규칙과 공개 역사 자료의 용어다. 기준은 main `9f4b174`다.
표시: **measured**는 사본(`wf-80-lab`)에서 돌려 본 것, **inferred**는 코드를 읽고 판단한 것, **guess**는 확인하지 않은 것이다.

## 권장안 요약

1. `Scenario`에 `start: u8`(시)을 `date` 다음에 더한다. 값은 다부동 6, 백마고지 6, 횡성 21이고, 시험용 `FIXED`는 셋 다 6이다. `START_HOUR`는 지운다.
2. 화면은 **전장 자료 `BattleMap.startHour`** 하나에서 시작 시각을 얻는다. 동기화 응답과 리플레이 프레임에는 넣지 않는다.
3. 일몰은 `(nf - start).rem_euclid(24) * 60`이다. 다부동 840, 백마고지 720은 그대로이고 횡성은 1,260이다.
4. 규칙 판은 `core-3`, 상태 형식은 2 그대로다. 데이터 판만 바뀐다.
5. 다부동과 백마고지의 전투는 데이터 판 말고는 달라지지 않는다. 데이터 해시를 상수로 묶고 견주니 두 전장의 전투 해시가 같았다(measured, 3장).
6. `npm run data`가 고쳐 주지 않아 손으로 고칠 값은 하나다: `src/api/replay.test.ts:134`의 끝 해시.

사용자가 정할 것은 둘이고(8장), 둘 다 권장안으로 진행할 수 있다.

## 1. 시작 시각을 아는 곳

| 곳 | 지금 | 할 일 |
| --- | --- | --- |
| `crates/core/src/coef.rs:313` | `START_HOUR = 6` | 지운다. 바로 위 주석은 날씨 구간의 설명만 남긴다 |
| `crates/core/src/weather.rs:22,28,57` | 주석 "from 06:00", 날씨 구간의 시계, `env_at`의 시 | `scn.start`를 읽는다. 난수를 뽑는 코드는 건드리지 않는다 |
| `crates/core/src/types.rs:137` | `Scenario`에 필드 없음 | `start`를 더한다 |
| `crates/core/src/data_fixed.rs:62-64` | 시험용 자료 | 손으로 `start: 6` 세 번(만들어 주는 도구가 없다) |
| `docs/research/data/scenarios.json`, `scripts/gen-core-data.mjs:55` | 원본과 생성기 | 값, 근거, 검사를 더한다. `data_catalog.rs`는 생성물이다 |
| `crates/wasm/src/live.rs:27,56` | "beginning at six", `nf - 6` | 위 3번의 식 |
| `crates/wasm/src/data.rs:68,73-90` | `map_json`이 `hist`만 받는다 | `&Scenario`를 받아 `startHour`도 낸다 |
| `crates/core/examples/balance.rs:10,333,360-361` | 문서용 시계 | `clock(start, minute)`. `case`가 `data`와 `c.map`을 이미 갖고 있다 |
| `src/components/battle/orders.ts:46-48` | `360 + m` | `gameClock(map, m)` |
| `StatusBar.tsx:26,35`, `SidePanel.tsx:259`, `AiLogTab.tsx:82` | `gameClock`을 부른다 | `map`을 넘긴다. `StatusBar`의 `mapName`은 `map`으로 바꾸고, `CommandWindow`가 `map`을 `AiLogTab`에 건넨다(`BattleView.tsx:228,313`) |
| `src/api/types.ts:3,361` | "06:00부터 지난 정수 분" | 설명을 고치고 `BattleMap`에 `startHour`를 더한다 |
| `src/components/map/fixture.ts:73` | 측정용 전장 | `startHour: 6` |
| `src/components/battle/orders.test.ts:80-83` | 06:00 단언 셋 | 4장 |

**고치지 않는 곳**

- `save.rs:86`은 `env_at`을 부르므로 저절로 맞는다.
- `coef.rs:77,237`의 360은 진지 분, `balance.rs:39`의 360은 지난 분, `FOG_HOURS [3, 6]`은 시계의 시다.
- `src/api/fake/scripted.ts:69`의 `13 * 60; // 19:00`은 시험에서만 쓰는 대역이다. 제품 코드가 이것을 불러오지 못하는 것은 `boundary.test.ts:36`이 본다. 주석만 "시작 13시간 뒤"로 고친다.
- `wasmSim.test.ts:40`의 설명은 다부동이라 그대로 맞는다.
- `deploy.ts:44`와 `toSync.ts:26`의 `sunsetAt: 0`은 어느 화면도 읽지 않는다. 읽는 곳은 `StatusBar` 하나다.

글로 된 06:00은 `validation-run.md:36,77,117`에 있다(5장). `ko.ts`, 도감, `GLOSSARY.md`, ADR, e2e에는 없다. `docs/checks/m2.md:346`은 날짜가 있는 기록이라 둔다.

## 2. 화면이 시작 시각을 얻는 길

**전장 자료(`BattleMap`)를 고른다.** 시작 시각은 전투 중에 변하지 않는 전장의 성질이다. 전투 화면과 리플레이 화면은 이미 `api.map()`을 읽은 뒤에 그린다(`BattleView.tsx:64`, `ReplayScreen.tsx:38`).

| | 전장 자료(권장) | 동기화 응답 |
| --- | --- | --- |
| 더 고칠 곳 | `types.ts`, `data.rs`, `fixture.ts` | `sim.ts`, `fog.ts`, `live.rs`, `scripted.ts`, `fog.test.ts`, `deploy.ts`, `toSync.ts`, `fixture.ts`, `wasmSim.test.ts` |
| 경계 스냅숏 | 바뀌지 않는다(measured) | 키가 하나 늘어 다시 쓴다 |
| 리플레이 | 이미 가진 `map`을 쓴다 | 프레임에 없어 따로 채워야 한다 |

- `gameClock`의 첫 인자는 숫자가 아니라 `Pick<BattleMap, "startHour">`로 한다. 숫자 둘이면 순서를 바꿔 넘겨도 컴파일러가 잡지 못한다. 이 모양으로 `tsc`가 통과했다(measured).
- **일몰**: 전투가 2,160분이고 두 번째 일몰은 빨라야 2,160분(백마고지)이라 첫 일몰 하나로 충분하다(셈). 횡성은 처음부터 "밤 · 일몰 18:00"으로 보인다.
- **리플레이 화면**: 밤 여부는 코어의 프레임이 주므로 맞다. 지금은 시계가 없고 "N분 / 2160분"만 보인다(`ko.ts:484`, 열 이름도 "분" `ko.ts:495`). 열린 질문 1이다.

## 3. 자료 판과 다시 만들기

**규칙 판을 올리지 않는 근거.** ADR 0001 459행: "불변 자료(`DataSet`)에 필드를 더하는 것은 데이터 판(해시)이 가리므로 규칙 판을 올리지 않고(#53의 교리), 같은 자료에서 판정이 달라지면 규칙 판을 올린다." 시작이 6인 자료에서 판정이 같은지 두 번 쟀다(measured).

| `core_hashes`에서 고치기 전과 달라진 줄 | `FIXED` | 출하 자료 |
| --- | --- | --- |
| 데이터 해시를 둔 채 | `data`와 `battle.*` 셋 | `data`, `weather`, `battle.*` 셋, `view.hoeng` |
| 데이터 해시를 상수로 묶고(사본에서만 한 실험) | **`data`뿐** | `data`, `weather`, `battle.hoeng`, `view.hoeng` |

`battle.*`는 데이터 해시를 담고 있어 움직인 것이고, 싸움의 경과는 같다.

**`npm run data`가 다시 만드는 것** (`scripts/data.sh`의 순서): `data_catalog.rs`와 `catalog-notes.json` → `stat-formulas.md`의 표 → WASM → 고정 리플레이 4건 → served 1건 → `golden_hashes.txt`.

| 만들지 않는 것 | 할 일 |
| --- | --- |
| `data_fixed.rs` | 손으로 고친다. `npm run data`보다 먼저 한다 |
| `src/api/replay.test.ts:134`의 끝 해시 | 새 `replay-dabu`의 `endHash`를 읽고 손으로 옮긴다 |
| parity 고정 자료 `tests/fixtures/*.json` | 고치지 않는다. `parity.rs:114`는 필드를 하나씩 적어 견주므로 그대로 통과한다(measured) |
| 저장 바이트 `save-v1.hex`, `state-v1.hex`, `state-v2.hex` | 고치지 않는다. 그대로 통과한다(measured). 이슈는 다시 만든다고 적었으나 필요 없다 |
| 경계 스냅숏 `wasmSim.test.ts.snap` | 위와 같다(measured) |
| `balance.md`, `validation-run.md` | `npm run balance`가 따로 쓴다 |

순서: 원본 JSON, 생성기, `types.rs`, `data_fixed.rs`, `weather.rs`를 고친다 → `npm run data` → diff를 읽는다 → `replay.test.ts:134`.

**diff에서 볼 것** (사본의 값, measured)

- 다부동 2건, 백마고지, served 리플레이는 `dataVersion`과 `endHash` 두 줄만 바뀐다. 명령 기록과 길이는 같다.
- 횡성 리플레이는 길이가 1,454분에서 1,803분으로 바뀌고, 여전히 전멸로 끝난다(`record_replays.rs`의 단언 통과).
- 새 데이터 판은 `7f6067dc…4048`이다. 필드의 자리가 `date` 다음일 때의 값이다.

`golden.rs:1-2`와 `data.sh:4-6`은 기준 해시가 규칙이 바뀔 때만 움직인다고 적는다. 이번에는 필드를 더해서 움직이므로 "자료의 필드가 늘 때도"를 덧붙인다.

## 4. 시험 계획 (test_first)

| 수용 기준 | 시험 | 단언 | 고치기 전 |
| --- | --- | --- | --- |
| 횡성 0분은 21시 밤, 600분에 낮, 1,260분에 밤 | 새 `crates/core/src/tests/weather.rs` | `env_at`의 0·180·599·600·1259·1260분에서 구간의 시, 시, 밤 | 실패. 0분이 6시다(measured) |
| 날씨 13구간이 21시부터, 안개는 03·06시만 | 같은 파일, 시드 0~299 | `h`가 21, 0, 3, …, 9. 안개가 난 시의 집합이 정확히 {3, 6} | 실패. 6시부터다(measured) |
| 3의 배수 아님: 불변식 | `tests/dataset.rs`에 하나 더 | 두 자료 모두 `start < 24 && start % 3 == 0` | 필드가 없어 컴파일되지 않는다. `data_catalog.rs`를 20으로 바꾸면 실패한다(measured) |
| 3의 배수 아님: 생성 | `src/research/catalog.test.ts:99`의 묶음 | 20, 24, −3, 7.5를 거절하고 6, 21은 통과 | 검사가 없어 던지지 않는다(inferred). 고친 사본의 생성기는 네 값 모두 exit 1이다(measured) |
| 일몰 18:00 | `src/api/fake/wasmSim.test.ts` | 횡성 0분의 `view`: `night: true`, `sunsetAt: 21 * 60` | `false`, 720(inferred) |
| 화면이 받는 값 | `src/api/core/data.test.ts:39` | `startHour`가 6, 6, 21 | 없음(inferred) |
| 시계 「1일차 21:00」, 180분 뒤 「2일차 00:00」 | `orders.test.ts`와 새 `StatusBar.test.ts` | `StatusBar`를 `renderToStaticMarkup`으로 그려 두 글자와 "일몰 18:00"을 본다 | 06:00(inferred). 고친 사본에서 통과(measured) |
| 옛 리플레이 거절 | `crates/replay/tests/parse.rs:137`, `replay.test.ts:120` | 목록에 앞 출하 판 `e5daf794…1a9c`를 더한다 | 지금 판이라 열린다(inferred) |
| 다부동·백마고지 그대로 | 새 시험 없음 | 3장의 해시와 5장의 표 | — |

- 생성기 시험은 원본을 갈아 끼울 수 있어야 한다. `generate(d, scn = scenarios)`로 인자를 하나 더한다. 지금은 모듈 맨 위에서 읽은 값을 쓴다(`gen-core-data.mjs:12,84`). 오류 글에 전장 이름이 나오도록 키도 함께 넘긴다.
- `npm run data`의 첫 명령이 생성기이고 `set -e`라서, 틀린 값이면 뒤의 파일은 다시 쓰이지 않는다(inferred).
- `StatusBar.test.ts`는 `{ ...fixtureMap(), startHour: 21 }`을 쓴다. 화면 폴더에서 `@/api/fake/data`를 불러오면 lint가 막는다(measured).
- 새 e2e는 권하지 않는다. 자료(`data.test.ts`)와 표시(`StatusBar.test.ts`)를 시험이 보고 그 사이는 타입이 잇는다.

**지우는 단언은 없다.** 바꾸는 것은 셋이다. `orders.test.ts:81-83`은 `startHour: 6`을 넘겨 같은 값을 계속 보고 21의 경우를 더한다. `replay.test.ts:134`는 새 해시로 바꾼다. `golden_hashes.txt`는 네 줄(`data`, `battle.*`)만 바뀌어야 한다.

## 5. 균형 배치와 문서

**견주는 방법.** 자료를 커밋한 뒤 `npm run balance`를 인자 없이 한 번 돌리고 다음을 본다.

```
cells() { sed -n '/balance:begin cells/,/balance:end cells/p' | grep -E '^\| (다부동|백마고지) \|'; }
diff <(git show 9f4b174:docs/research/balance.md | cells) <(cells < docs/research/balance.md) && cells < docs/research/balance.md | wc -l   # 차이 없음, 32
```

구간을 자르지 않으면 손으로 쓴 표(`balance.md:108-125`)의 줄이 섞인다. `validation-run.md`의 `dabu`와 `baek` 생성 구간도 diff가 비어야 한다. 조합마다 4판으로 줄인 배치에서는 32칸이 모두 같고 횡성 16칸이 모두 달랐다(measured, 앞뒤 각각 1분 안쪽).

**지금 고칠 수 있는 문장**

| 자리 | 고칠 것 |
| --- | --- |
| `PRD/DivisionCommandPost_PRD.md:87` 「전장」 행 | "전장마다 시작 시각이 있다"와 #80 링크 |
| `balance.md:77` | "뒤의 값은 아래 표에서 왔다"가 횡성에서 틀리게 된다. "뒤의 값은 이 문서의 `core-3` 판(커밋 `039330b`, 모두 06:00 시작)에서 왔다"로 바꾼다. 72~130행의 나머지는 두 판의 기록이라 그대로 둔다 |
| `validation-run.md:36` 첫 문장 | 전장마다 시작 시각이 있고 다부동과 백마고지는 06:00, 횡성은 21:00이다. `START_HOUR` 언급을 지운다 |
| `validation-run.md:158,161` | "앞 판"을 "`core-2` 판"으로. 앞 판이 이제 `core-3`이다 |
| `validation-run.md:172` | 시작 시각은 #80에서 자료로 두었고, 경과의 속도는 알려진 한계로 둔다 |

**숫자가 나온 뒤에 고칠 문장**

| 문서 | 줄 |
| --- | --- |
| `validation-run.md` | 28, 31(끝 문장), 36(둘째 문장), 115, 116, 117("06:00에 시작한다"와 "낮에 시작하고"도), 118, 120, 170, 171 |
| `balance.md` | 13(걸린 시간과 날짜), 67~70, 195("벗어난 여섯 조합"), 220~225, 227(덤의 범위), 234(횡성), 245~247, 250, 251 |

다부동·백마고지만 말하는 줄(`balance.md:235-237,248,249`, `validation-run.md:27,29,73-77,157-160,169`)은 32칸이 같으면 그대로 맞다. 벗어난 조합의 목록이 달라지면 크레딧 시험의 대상도 바뀌므로 195행과 220~225행은 줄 수부터 다시 본다.

## 6. design_note

- **data_shape**: `Scenario { date, start: u8, nf, nt, … }`. `start`는 0~21의 3의 배수다. API는 `BattleMap.startHour: number`. 게임 분의 뜻은 그대로다.
- **state_owners**: 값의 주인은 `scenarios.json`(시험은 `data_fixed.rs`) 하나다. 전투 상태, 저장, 리플레이에는 넣지 않는다.
- **boundary**: 코어는 `scn.start`를 읽는다. WASM은 `data_json`의 전장에 `startHour`를, `view`에 셈이 끝난 `sunsetAt`을 낸다. 화면에서 시각을 셈하는 곳은 `gameClock` 하나다.
- **후보**: A. 전장 자료(**권장**). B. 동기화 응답. 까닭은 2장이다.
- 3시간 검사는 생성기와 불변식 시험에만 둔다. 이 값은 밖에서 들어오는 바이트가 아니라 정적 자료라 실행 중 검사는 필요 없다.

## 7. 커밋 순서, 소유 파일, 위험

1. `feat(core)`: 시험, 코어, 생성기, 원본 자료, `live.rs`, `balance.rs`, 다시 만든 자료와 해시. `START_HOUR`를 지우면 예제도 컴파일되지 않으므로 나누지 않는다.
2. `feat(ui)`: `data.rs`의 `startHour`, `types.ts`, `gameClock`과 호출자, 화면 시험.
3. `docs`: PRD와 「지금 고칠 수 있는 문장」.
4. `docs(research)`: 배치 결과와 해석. 1번 뒤에 자료가 바뀌면 배치를 다시 돌려야 하므로, 1번의 리뷰가 끝난 뒤에 돌린다.

**소유 파일**

- 코어: `crates/core/src/{types,coef,weather,data_fixed,data_catalog}.rs`, `crates/core/src/tests/{mod,weather,dataset}.rs`, `crates/core/examples/balance.rs`, `crates/core/tests/{golden.rs,golden_hashes.txt}`
- 경계와 기록: `crates/wasm/src/{live,data}.rs`, `crates/replay/fixtures/*.json`, `crates/replay/tests/parse.rs`
- 생성: `scripts/{gen-core-data.mjs,data.sh}`, `docs/research/data/scenarios.json`, `src/research/catalog.test.ts`
- 화면: `src/api/{types.ts,replay.test.ts}`, `src/api/core/data.test.ts`, `src/api/fake/{wasmSim.test.ts,scripted.ts}`, `src/components/battle/{orders.ts,orders.test.ts,StatusBar.tsx,StatusBar.test.ts,SidePanel.tsx,BattleView.tsx}`, `src/components/battle/command/{AiLogTab,CommandWindow}.tsx`, `src/components/map/fixture.ts`, `src/components/replay/ReplayScreen.tsx`(질문 1이 A일 때)
- 문서: PRD, `docs/research/{balance,validation-run}.md`

**위험**

- 앞 데이터 판의 리플레이와 저장은 열리지 않는다. ADR이 정한 동작이고, M3에서 실제 기록이 쌓이기 전이라 지금이 싸다.
- 1번 커밋만 있는 상태에서는 횡성의 화면 시계가 06:00인데 밤으로 보인다. 두 커밋을 한 PR로 병합한다.
- 횡성의 균형은 달라진다. 앞 조사의 작은 판에서는 국군 공격이 85%에서 71%로 내렸다(24판씩, 세 전장을 모두 옮긴 값). 이긴 쪽이 바뀌는지는 배치가 정하고, 결과에 맞춰 계수를 고치지 않는다.

## 8. 열린 질문

1. **리플레이 화면에 시계를 보일까?** 이슈는 리플레이의 시각도 같은 셈을 쓴다고 적었지만, 이 화면에는 지난 분만 있다.
   - **A(권장)**: 지난 분 옆에 `gameClock(map, shown)`을 따로 한 칸 보인다. `<output>`은 그대로 두어 e2e(`replay.spec.ts:6-7`)를 고치지 않는다. AI 기록 표의 "분" 열도 그대로 둔다.
   - B: 그대로 둔다. 지난 분은 시작 시각과 상관없이 맞다.
2. **횡성 21시의 근거를 어디에 적을까?** 지금 전장 자료에는 근거 칸이 없고 `catalog-notes.json`은 진영의 칸만 다룬다.
   - **A(권장)**: `scenarios.json`의 `start` 옆에 `startNote`로 적는다: "20:30께 시작 [kpa-083, Mossman p.266, A]. 날씨 구간이 3시간이라 21시로 올림했다". 생성기는 모르는 키를 읽지 않는다(measured).
   - B: `catalog-notes.json`에 전장의 칸을 만든다. 산정식 표와 1:1인지 보는 시험(`catalog.test.ts:30`)과 출처 시험도 고쳐야 한다.

## 9. 확인한 것과 하지 않은 것

- 사본에서 돌린 것: `cargo test --workspace`(기준 해시 시험 하나만 실패, 예상대로), 관련 vitest 34개 파일(`orders.test.ts`와 `replay.test.ts:134`만 실패, 예상대로), `tsc`, 4판 균형 배치 앞뒤.
- 돌리지 않은 것: `npm run engines` 전체(네이티브와 WASM의 해시 대조 포함), e2e, 전체 lint, 인자 없는 균형 배치, `npm run data`를 한 번에 돌리는 일(단계는 따로 돌렸고 `stat-formulas.md` 쓰기와 기준 해시 쓰기는 뺐다).
- 시험해 본 패치는 `/home/dominelinux/wt/DivisionCommandPost/wf-80-lab/trial.diff`에 있다. 참고용이고 이 계획과 다른 곳이 있다(`generate`의 인자, 리플레이 시계, 문서가 빠졌다).

RESULT_SUBMITTED /mnt/c/dev/DivisionCommandPost/.routing/evidence/WO-wf80-plan-r1.md
