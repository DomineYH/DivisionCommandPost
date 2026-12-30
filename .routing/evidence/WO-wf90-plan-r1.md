# #90 구현 계획: 적이 있는 칸이면 앞 칸에서 멈춘다 (WO-wf90-plan-r1)

웹 브라우저 역사·군사 교육 게임 「사단 지휘소」의 규칙이다. 군사 용어는 게임 규칙과 공개 역사 자료의 용어다. 기준은 main `eafc059`다.
표시: **[측정]** 사본 `wf-90-lab/src`에서 돌려 확인, **[코드]** 파일:줄로 확인, **[추론]** 돌려 보지 않음.

## 권장안 요약

1. **`crates/core/src/movement.rs`의 `arrive`에서 막는다.** 들어갈 칸에 살아 있는 적이 있으면 칸을 옮기지 않고 점령도 하지 않으며 길만 지운다. 이동 명령 끝내기, 서로 식별, 약한 부대의 패주는 `arrive`의 뒷부분이 이미 한다. 제품 코드는 20줄 안팎이 바뀐다.
2. 이것으로 같은 칸이 생기는 길이 모두 닫힌다. 전장 셋의 전투에서 적과 같은 칸에 선 부대·분이 224 / 636 / 905에서 0 / 0 / 0이 됐다 **[측정]**.
3. **`039330b`를 그대로 따라 하면 네 곳에서 막힌다** **[측정]**. 모두 5절에 새 값이 있다.
   - `record_replays.rs:102`의 시드 7이 더는 전멸로 끝나지 않아 `npm run data`가 멈춘다. 시드 0으로 바꾼다.
   - `crates/wasm/tests/live.rs:157-178`(800명째 손실의 분), `src/api/replayScore.test.ts:21-24`(1275분), `crates/core/src/tests/movement.rs:110`(막힌 횟수)도 깨진다.
4. **past-1의 점수(6 대 4, 손실 287과 1,098)는 그대로다.** `seed.test.ts`가 고치지 않고 통과했다 **[측정]**. 그래서 e2e는 `wasm.spec.ts:33`의 판 이름만 바뀐다 **[추론: e2e는 돌리지 않았다]**.
5. 막힌 부대가 매분 헛걸음하는 일은 없다. 다만 내장 AI 둘이 10~30분 주기로 같은 칸을 두고 되풀이하는 일이 드물게 있다. AI의 판단이라 범위 밖이고, 보고만 한다(3절).

## 1. 같은 칸이 생기는 모든 길

부대의 칸(`idx`)을 쓰는 곳은 넷뿐이고, 죽은 부대를 되살리는 코드는 없다 **[코드: `.idx =`와 `.alive =` grep]**. 처음에 겹치지 않았다면 아래 표로 끝까지 겹치지 않는다.

| 길 | 자리 | 새 규칙 뒤 |
| --- | --- | --- |
| 도착 | `movement.rs:64` | **여기를 막는다.** 마주 걷는 두 부대도 서로 막혀 둘 다 제자리에 남는다 |
| 후퇴 | `combat.rs:90`, `:114` | 이미 닫혀 있다. 적이 선 칸을 고르지 않는다. 그 칸으로 걷던 적은 도착에서 막힌다 |
| 점령 뒤 전진 `seize` | `combat.rs:128-139` | 칸을 옮기지 않고 길과 이동 명령만 준다. 걸음을 뗄 때와 도착할 때의 검사를 지난다 |
| 배치 | `battle.rs:305` | 구역이 0~3행과 7행 이후로 나뉜다(`coef.rs:325-326`, `deploy.rs:78-81`, `src/api/fake/rooms.ts:346-349`). `Battle::new`와 리플레이 해석(`crates/replay/src/lib.rs:99-132`)은 겹침을 거절하지 않지만 앱은 그런 편성을 만들지 않는다 |
| 저장 복원 | `save.rs:56-68` | `core-3` 저장은 판에서 거절된다(`:61`). `core-4` 저장은 겹치지 않은 상태에서 나온다(질문 1) |
| 죽는 순서 | `units.rs:88-102` | `alive`가 곧바로 꺼진다. 같은 틱에 먼저 죽은 적은 길을 막지 않고, 아직 산 적은 막는다. 겹침은 생기지 않는다 |

## 2. 고칠 모양

| 후보 | 좋은 점 | 나쁜 점 |
| --- | --- | --- |
| **A. `arrive` 안에서 가른다(권장)** | 식별, 이동 명령 끝내기, 패주를 그대로 함께 쓴다 | `arrive`가 "도착하지 못함"도 다룬다. 한 줄 주석으로 밝힌다 |
| B. `move_units:25`에서 가른다 | `arrive`의 뜻이 그대로다 | 식별과 패주를 되풀이하거나 `arrive`를 둘로 쪼개야 한다 |

`begin_step`과 겹치는 것은 검사 한 줄이다. `movement.rs` 안의 작은 함수로 묶어 둘이 쓴다. `units.rs`에는 두지 않는다. `validation-run.md:73`이 `units.rs:68`을 줄 번호로 가리키기 때문이다. `retreat`의 같은 검사(`combat.rs:90`)는 범위 밖이라 둔다.

```rust
/// Nobody enters a hex where an enemy stands, neither when a step begins nor when it ends.
fn held(s: &State, side: Side, to: Hex) -> bool {
    own(s, side.foe()).any(|(_, e)| at(e) == to)
}

/// Ends the step: in the next hex, or where the unit stands if an enemy got there first.
fn arrive(env: &Env, s: &mut State, out: &mut Out, u: UnitIx) {
    let unit = &s.units[u as usize];
    let (side, to) = (unit.side, unit.next);
    let shut = to.is_some_and(|to| held(s, side, to));
    let unit = &mut s.units[u as usize];
    clear_step(unit);
    if shut {
        unit.path.clear();
    } else {
        unit.idx = to;
        capture(env, s, out, u);
    }
    // `let mut fresh = false;`부터는 지금 코드 그대로
```

`begin_step`의 검사(`:35`)도 `held`를 부른다. 이 조각은 사본에서 컴파일했고, 이동 시험이 통과했으며 `battle.*` 해시와 횡성 기록의 끝 해시가 아래 측정에 쓴 코드와 같았다 **[측정]**. `use`에 `Hex`, `Side`, `own`을 더하고 `alive`를 뺀다.

막힌 뒤의 상태:

| 필드 | 값 | 까닭 |
| --- | --- | --- |
| `idx`, 목표의 주인 | 그대로 | 들어가지 않았다. `Capture` 사건도 없다 |
| `next`, `step_*` | 없음, 0 / 0 / 1분 | `clear_step`. 상태 형식의 약속과 같다(`save.rs:135-139`) |
| `path` | 빔 | **꼭 지워야 한다.** 남은 길은 들어가지 못한 칸에서 이어진다 |
| `order` | `Move`는 없음, `Attack`은 그대로 | 뒷부분의 `path.is_empty()` 갈래(`:79-81`)가 끝낸다 |
| 식별 | 인접한 적과 서로 식별, 3분 유지 | 뒷부분의 `spot_now`. 막은 적은 거리 1이라 늘 든다 |
| `fresh`의 명령 취소 | 달라지는 것 없음 | 길과 이동 명령이 이미 없고 공격 명령은 원래 취소하지 않는다(`:75`) |
| `ent` | 0 | 걸음을 뗄 때 지웠다(`:55`). 되살리려면 옛 값을 저장해야 하고, 그러면 상태 형식이 바뀐다 |
| 포의 `emplaced`, `setup_left` | 거짓, 이어서 `emp`분 동안 방열 | 걸음을 뗄 때 거뒀다(`:57`). 멈춘 포는 `support.rs:68-79`가 다시 놓는다 |
| `mission`, `delay` | 없음, 0 | 길을 받을 때와 출발할 때 이미 그렇다 |
| `str` ≤ 12인 부대 | 도착했을 때처럼 `kill` | 뒷부분 그대로다. 살려 두어도 그 분의 끝에 죽는다(`combat.rs:277-281`) |

## 3. 뒤따르는 동작

- **공격 명령**: 같은 분의 `press`(`combat.rs:222-248`)가 잇는다. 표적이 거리 1이면 곧바로 공격하고, 아니면 길이 비었으므로 새 길을 찾는다. 길찾기는 아는 적의 칸을 닫으므로(`path.rs:143-149`) 막은 적을 돌아간다. 길이 없으면 명령이 끝난다.
- **이동 명령**: 끝난다. 내장 AI 부대는 다음 차례(10분마다)에 다시 정한다. 사람의 부대는 새 명령을 기다린다.

192판(조합 16 × 전장 3 × 시드 0~3)에서 도착이 막힌 일은 5,392번, 판마다 28번이다 **[측정]**. 공격 명령이던 1,757번의 같은 분 끝:

| 돌아감 | 막은 적을 공격 | 이동으로 바뀜 | 옆의 다른 적을 공격 | 명령 끝남 | 길 없이 대기 | 그 분에 비워진 같은 칸으로 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 699 | 506 | 394 | 101 | 33 | 14 | 10 |

- **매분 헛걸음은 없다.** 96판에서 같은 부대가 같은 걸음을 또 막힌 간격은 모두 5분 이상이고, 145번 가운데 143번이 10분 이상이다 **[측정]**.
- **느린 되풀이는 있다.** 한 시간 안에 같은 걸음을 또 막힌 것이 259번(4.8%)이고 가장 긴 것은 38번 이어졌다 **[측정]**. 백마고지, 인민군 공격, 인민지원군 방어, 시드 0의 부대 35가 보기다. 공격받은 포가 옆 칸으로 밀려났다가 AI의 회피로 먼저 돌아오고, 공병은 `seize`로 그 칸에 가다 막힌다. 20분마다 되풀이된다. 후퇴, `seize`, AI 회피가 맞물린 것이라 이 이슈에서 고치지 않는다(질문 4).

**일어날 수 없게 되는 것(목록만):**

- `combat.rs:240`의 `<= 1`과 `vision.rs:110`의 `d <= 1` 가운데 거리 0인 경우. `vision.rs:88`의 `d <= 1`은 자기 칸을 보는 데 쓰므로 그대로 필요하다.
- 자기가 선 칸으로 걷는 걸음. 48판에서 1,420부대·분이던 것이 0이 됐다 **[측정]**. `save.rs:5-6`의 주석이 이것을 "전투에서 일어나는 일"로 적고 있다.

`<=`를 `==`로 바꾸는 것은 권하지 않는다. 동작이 같고 규칙 diff만 커진다. **주석의 그 구절만 지운다.** 같은 파일의 판 번호를 고치는 김에 거짓이 된 문장을 바로잡는 것이다.

## 4. 시험 계획 (test_first)

| 기준 | 자리 | 단언 | 고치기 전의 모습 |
| --- | --- | --- | --- |
| AC1, AC3 | `crates/core/src/tests/movement.rs`에 새 시험 하나 | `u1`이 목표 칸(`obj_idx[0]`)으로 걷는 도중 `u2`를 그 칸에 놓고 걸음이 끝날 때까지 `tick`. 떠나온 칸, 걸음·길·이동 명령 없음, `seen` 2 / 2, 목표의 주인은 방어측, 사건 없음 | 실패: 목표 칸에 들어가 있고 길이 한 칸 남는다 **[측정]** |
| AC1 같은 틱 | 같은 시험 | 두 부대의 `step_ticks`를 맞춰 한 틱에 도착. 번호가 앞선 부대만 들어간다 | 실패: 둘 다 그 칸에 선다 **[측정]** |
| AC2 | 같은 시험, 공격 명령으로 | 명령이 남고, `b.step()` 뒤 `on: true` | 앞 단언에서 실패 **[측정]** |
| AC4 | `crates/core/tests/determinism.rs:87` `play` | 분마다 살아 있는 적 둘이 같은 칸에 없다. `d4_d8`이 전장 셋의 36시간 AI 전투를 이미 돌리므로 **전투를 더 돌리지 않는다** | 실패: 다부동 208분 **[측정]**. 고친 뒤 통과, `d4_d8`만 11.8초(기존 시험의 시간) |
| AC4 보강 | `movement.rs:81` `an_enemy_in_the_way_is_always_observed` | 사람의 무작위 명령에서도 틱마다 칸을 옮긴 부대가 적의 칸에 들지 않았다 | 실패: 125틱 **[측정]** |
| AC5 | `tests/save.rs`, `versions.rs`, `golden.rs`, `npm run engines` | 5절 | 판 이름과 해시로 실패 |

- **고칠 기존 시험**: `movement.rs:122` `stopped_by_an_enemy`는 걸음을 떼기 전에 막힌 것만 세어 7번이 된다(`> 10`에서 실패). 다음 칸을 `was.next.or(was.path.first().copied())`로 보고 `now.idx == was.idx`를 더해 도착에서 막힌 것도 세면 16번이다 **[측정]**. 문턱은 낮추지 않는다.
- **`parity.rs`는 이 규칙에 걸리지 않는다.** 함수별 값만 견주고 전투를 돌리지 않는다. 17건이 모두 통과했다 **[측정]**. `fixtures/*.json`도 손대지 않는다.
- 사본에서 네이티브와 WASM의 `core_hashes`가 같았다 **[측정]**. 리플레이 다섯의 대조는 `npm run engines`가 한다.

## 5. 규칙 판 `core-4`: 손댈 곳 전체

**손으로, `npm run data` 전에**

| 자리 | 바꿀 것 |
| --- | --- |
| `crates/core/src/save.rs:23`, `:5-6` | `core-4`, 주석의 구절 |
| `crates/core/src/tests/save.rs:76`, `:96` | `b'3'` → `b'4'`, `b"core-4"` |
| `crates/replay/fixtures/replay-{baek,dabu,hoeng,orders,served}-core-3.json` | `git mv`로 `core-4`. 옛 파일이 남으면 `engines.sh`가 실패한다 |
| `crates/wasm/examples/record_replays.rs:102` | 시드 7 → **0**(1,163분에 전멸). 0~95 가운데 가장 작은 시드다 **[측정]** |
| `crates/replay/tests/parse.rs:11-12` | 파일 이름 |
| `crates/wasm/tests/replay.rs:12-14`, `:144` | 파일 이름, 거절하는 판 목록에 `core-3` 추가 |
| `crates/wasm/tests/versions.rs:7` | 판 |
| `src/api/core/index.test.ts:12,33,43` | 판 |
| `src/api/replay.test.ts:60,75,134,135,142,161,167` | 판, 파일 이름. 75는 served 기록을 쓰는 자리라 먼저 고친다 |
| `src/api/replayScore.test.ts:10`, `src/api/fake/wasmSim.test.ts:23`, `src/api/fake/wasmPerf.long.test.ts:9,54` | 파일 이름 |
| `e2e/wasm.spec.ts:33` | 판 |

**`npm run data`(`scripts/data.sh`)가 다시 만드는 것**

- 리플레이 다섯의 내용. 끝 해시의 대조값 **[측정]**: dabu `4283083f…`, baek `eaeec946…`, hoeng `f542f9ea…`, orders `6f671bb5…`, served `6bea9a27…`. 구현의 값이 다르면 동작이 이 계획과 다른 것이다.
- `crates/core/tests/golden_hashes.txt`의 `battle.*`와 `view.*` 여섯 줄. `battle.*`의 대조값은 dabu `45d79891…`, baek `8c184dab…`, hoeng `e51e2e55…`다 **[측정]**. **앞 여덟 줄은 바뀌면 안 된다.**
- WASM 산출물(커밋하지 않는다). 자료와 산정식 표는 달라지지 않아야 한다.

**손으로, `npm run data` 뒤에 새 결과를 읽고** **[측정]**

| 자리 | 지금 | 새 값 |
| --- | --- | --- |
| `src/api/replay.test.ts:137` | `db12e275…` | dabu 기록의 새 `endHash` |
| `src/api/replayScore.test.ts:21-24` | 1275분 | **1566분**. 방어측이 본 손실이 넷 중 셋인 분은 이때뿐이다. 152분의 단언은 그대로 통과한다 |
| `crates/wasm/tests/live.rs:157-178` | 시드 6, 476 / 477분, 480 | 시드 6에서는 900분까지 800명에 닿지 않는다. **시드 25, 357 / 358분, 360**으로 바꾸면 통과한다 |

**바뀌지 않는 것**: `seed.test.ts:20-21` **[측정]**, 같은 값을 쓰는 `e2e/results.spec.ts`와 `e2e/replay.spec.ts:56,63` **[추론]**. `docs/checks/m2.md`의 `core-2`는 그때의 기록이라 두고, `039330b`도 고치지 않았다.

**찾는 법**: `git grep -n "core-3"`으로 이름을, `cargo test --workspace --no-fail-fast`와 `npx vitest run src`로 값을 찾는다. 사본에서 vitest는 521건 통과, 2건 실패였고 그 둘이 위 표의 첫 두 줄이다.

## 6. 문서

- `docs/adr/0001-determinism-contract.md:466` 끝: "`core-4`는 #90(적이 있는 칸에 들어가지 않는다)이고 형식은 2 그대로다."
- `PRD/DivisionCommandPost_PRD.md:94`(이동 행): "적이 있는 칸에는 들어가지 못하고 앞 칸에서 멈춘다"와 #90 링크.
- `npm run balance`는 커밋 1의 코드가 확정된 뒤 **한 번만** 돌린다. 생성 구간은 프로그램이 쓴다.

| 문서 | 새 표와 맞출 손글 |
| --- | --- |
| `balance.md` | 13(걸린 시간), 67-70, **77의 끝 두 문장**(다부동과 백마고지도 다른 절과 달라진다), 164(`core-4`에서도 다시 재지 않았다), 195, 216-227, 231-235, 239-249 |
| `validation-run.md` | 27-29, 31, 36, 73-77, 115-118, 120, 157-161, 170-171 |

견줌은 이렇게 두기를 권한다.

- 「침투 행동의 앞과 뒤」(`balance.md:72-130`)는 **제목과 표를 그대로 둔다.** `validation-run.md:31`이 그 제목으로 링크한다. 77행에 "이 절은 `core-4` 전의 값이다"만 밝힌다.
- 그 뒤에 짧은 절 「적이 있는 칸에 들어가지 않는 규칙의 앞과 뒤(core-3와 core-4)」를 둔다. 진영별 다섯 줄, 검증 사례 여섯 줄, 표준오차의 3배를 넘은 칸만 싣는다. 셈법은 앞 절을 가리킨다.
- 앞의 값은 `eafc059`의 `balance.md`에서 가져온다. 데이터 판, 시드, 크레딧, 시작 시각이 모두 같아 규칙만의 차이가 된다.
- `balance.md:195`의 "다섯 조합"은 기준을 벗어난 조합의 수라 달라질 수 있다. 달라지면 216-235의 권고도 다시 쓴다.

## 7. design_note, 커밋, 소유 파일

- **data_shape**: 바뀌지 않는다. `State`, 저장 바이트의 모양, `Event`, 리플레이 형식이 그대로다.
- **state_owners**: 부대의 칸은 `movement::arrive`와 `combat::retreat`만 옮긴다. 둘 다 적의 칸을 거절한다.
- **boundary**: `movement.rs` 안에서 끝난다. 후보와 권장은 2절.

커밋(각각 검사가 통과하는 상태):

1. `feat(core)`: 규칙, 시험, `core-4`, 리플레이, 골든. 실패하는 시험을 먼저 돌린 기록을 보고에 남긴다.
2. `docs`: ADR과 PRD 한 줄씩.
3. `docs(research)`: 균형 배치와 해석.

**소유 파일**: `crates/core/src/{movement,save}.rs`, `crates/core/src/tests/{movement,save}.rs`, `crates/core/tests/{determinism.rs,golden_hashes.txt}`, 5절의 `crates/replay`·`crates/wasm`·`src/api`·`e2e` 파일, 6절의 문서 넷.

## 8. 위험

- **균형이 움직인다.** 명세의 조사에서 공격측 승이 584판에서 560판으로 줄었다. 결과에 맞춰 계수를 고치지 않는다(AC6).
- **`core-3` 저장과 리플레이는 새 앱에서 열리지 않는다.** 앞선 판 올림과 같다.
- 멈춘 까닭을 플레이어에게 알리는 사건은 없다. 걸음을 뗄 때 막힌 지금과 같고 화면은 범위 밖이다.
- 이 계획에서 돌리지 않은 것: e2e, lint, typecheck, `engines` 전체, 균형 배치.

## 9. 열린 질문 (권장안대로 진행할 수 있다)

1. **복원에서 적과 겹친 상태를 거절할까?** 권장: 하지 않는다. `Battle::new`가 받는 편성을 `restore`가 거절하게 되고, 겹친 상태도 패닉 없이 돌아간다(옛 규칙에서 늘 있던 일이다).
2. **전멸 기록의 시드는?** 권장: 0. 가장 작고 기록도 1,803분에서 1,163분으로 짧아진다.
3. **`live.rs`의 시드는?** 권장: 25. 0~47에서 800명을 넘는 시드는 25, 33, 35뿐이다.
4. **AI의 느린 되풀이를 새 이슈로 둘까?** 권장: #90을 병합한 뒤 이 보고서의 수치로 이슈 하나를 연다. 여는 것은 host와 사용자가 정한다.

RESULT_SUBMITTED /mnt/c/dev/DivisionCommandPost/.routing/evidence/WO-wf90-plan-r1.md
