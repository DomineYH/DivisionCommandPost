# WO-wf46-plan-r1 계획 보고: 결정성 규약(ADR 초안)과 코어 기반 이식 계획

- order: WO-wf46-plan-r1 (revision 1) · task: wf-46 · role: planner · input_version: main@01bdd8a
- 대상: 웹 브라우저 역사·군사 교육 게임 「사단 지휘소」, 이슈 #46 「M2: 결정성 규약과 코어 기반」
- 쓴 파일: 이 파일 하나. 저장소는 고치지 않았다. 계산 확인 스크립트는 `/tmp/wf46-plan/`에만 있다(9장).
- 근거 표시: `파일:줄` 또는 `#이슈` = 읽은 사실 · **measured** = 이번에 직접 돌려 잰 값 · **inferred** = 읽은 사실에서 추론 · **guess** = 확인 못 함(구현자가 확인해야 함)

## 0. 요약

권장안 한 줄씩. 자세한 결정·근거·기각한 후보는 1장(ADR 초안)에 있다.

1. **고정소수점**: `Fx` = `i64` 하나, 소수 32비트(Q31.32). 곱셈·나눗셈은 `i128` 중간값, 반올림은 전부 "+∞ 쪽 반올림(half-up)" 하나. 넘침은 패닉(조용히 감기지 않는다).
2. **누적 값은 정확한 단위로 바꾼다**: 시각은 1/4분 틱(정수), 진지는 분(정수, 180분 = 1단계), 이동 진척은 "걸음에 쓴 틱 수 + 걸음에 드는 분". 병력·조직력·탄약·손실은 `Fx`.
3. **`pow(r, ±0.9)`**: 정수 비트별 log2/exp2(상수 40개). 유효 구간 [0.1, 10]에서 오차 ≤ 2^-32(0.54 ulp, measured). **`cos`**: 날씨가 쓰는 입력은 8개뿐이라 8칸 표.
4. **난수**: Mulberry32를 `u32` 감김 연산으로 그대로. `unit()`이 u32/2^32를 `Fx`로 **정확히** 돌려준다(소수 32비트를 고른 이유의 하나). 시드 0 → 12345 유지.
5. **직렬화·해시**: 손으로 정한 정규 바이트(고정 폭 리틀엔디언, 길이 접두, 선언 순서) + SHA-256(이미 있는 `sha2`). serde는 코어에 넣지 않는다.
6. **정렬·동점**: 안정 정렬(`sort_by`)만, "처음 나온 최댓값이 이긴다", `move.ts:32-33`의 힙을 그대로 옮긴다.
7. **데이터**: Node 스크립트가 JSON에서 정수·`Fx`·문자열만 있는 Rust 소스(`data_demo.rs`)를 만든다. 코어에 JSON 파서·serde·부동소수 없음. 규칙 함수는 데이터를 인자로 받는다(전역 조회 없음).
8. **대조 자료**: vitest 테스트 하나가 TS 엔진에서 뽑아 `crates/core/tests/fixtures/*.json`에 두고, 같은 테스트가 평소에는 "파일이 지금 TS 엔진과 같은지"를 검사한다.
9. **engines**: 모듈별 결과 해시 8줄을 네이티브 예제와 WASM 내보내기가 각각 찍고 `diff`한다. clippy는 **지금 로컬에도 CI에도 없다**(measured) → 설치 한 줄씩 필요.

이번에 잰 핵심 사실(measured, 9장에 명령과 출력):

- 날씨: 제안한 정수 계산이 TS와 **3전장 × 시드 10만 개(13구간) 전부 일치**, 난수 상태도 일치. 다른 건수 0.
- 시선: 같은 식을 정수 유리수로 정확히 계산하면 TS와 **전체 칸 쌍의 0.074~0.087%가 다르다**(다부동 759 / 백마 640 / 횡성 685, 각 870,540쌍). 기존 테스트의 3000쌍 표본에서는 6 / 2 / 3건. **다른 쌍은 전부** "선이 칸 변의 한가운데를 지나 dx = dz가 정확히 같은" 경우이고, TS는 여기서 부동소수 오차로 갈린다. 원인이 하나로 닫힌다.
- 이동 진척: TS는 걸음의 12.2%(45,390걸음 중 5,540)에서 정확한 산술보다 1/4분 늦게 도착한다. `stepMin`이 1/4분의 정수배일 때만, 그중 53%에서만 일어나는 부동소수 잡음이다. 진지도 TS는 181분에 1단계(정확히는 180분).
- #47 식의 값 범위: `r` ∈ [0.0054, 57.9], 경로 비용 ≤ 1,100분, `stepMin` ∈ [1.2, 116.7], 진영 손실 ≤ 8,695명. 전부 `Fx` 범위(±2.1×10⁹)의 1/1000 미만.
- 자동 배치는 **시드를 읽지 않는다**(`deploy.ts:1`, `deploy.ts:39`). 수용 기준의 "시드 여럿"은 그대로는 뜻이 없다(7장 Q3).

---

## 1. ADR 초안 본문

아래를 그대로 `docs/adr/0001-determinism-contract.md`로 둘 수 있다(`docs/adr/`는 아직 없다, `docs/agents/domain.md:21-22`의 위치·이름 형식을 따른다).

````markdown
# ADR 0001: 코어 결정성 규약

- 상태: 제안 (이슈 #46에서 확정)
- 날짜: 2026-12-17
- 적용 범위: `crates/core` 전부. M2의 뒤 이슈(#47, #48, #49, #53)는 이 문서를 따른다.

## 맥락

Rust 코어는 서버(네이티브)와 브라우저(WASM)에서 같은 시드와 명령 기록으로 같은 상태 해시를 내야 한다
(PRD 7장 구성 요소 표, 12장 결정론). 옮겨 올 TS 엔진(`src/engine`)은 IEEE-754 배정밀도, `Math.pow`·`Math.cos`,
`Map`의 삽입 순서, 안정 정렬에 기댄다. PRD 7장은 코어에서 부동소수점을 금지한다.

TS 엔진과 상태 해시가 같을 수는 없다(#45). 목표는 (1) 네이티브와 WASM의 정확한 일치,
(2) 정수 영역 함수의 TS와의 정확한 일치, (3) 나머지는 차이의 건수와 원인을 댈 수 있는 것이다.

## 결정 1. 수: 고정소수점 `Fx`

**형식.** `Fx`는 `i64` 하나를 감싼다. 값 = raw / 2^32 (부호 있는 Q31.32).
범위는 ±2^31(약 ±2.1×10⁹), 해상도는 2^-32(약 2.3×10⁻¹⁰)다.

**연산.**

| 연산 | 정의 |
| --- | --- |
| 덧셈·뺄셈·부호 | `i64` 그대로. 넘치면 패닉 |
| `Fx × Fx` | `((a as i128 * b as i128 + (1 << 31)) >> 32)`를 `i64`로. 범위를 넘으면 패닉 |
| `Fx ÷ Fx` | `n = (a as i128) << 32`, `d = b as i128`. `d < 0`이면 둘 다 부호를 바꾼다. 결과 `(2n + d).div_euclid(2d)`. `b = 0`이면 패닉 |
| `mul_int(k)` | `raw * k`. 정확하다(반올림 없음) |
| `div_int(k)` | 위 나눗셈과 같은 반올림으로 `raw / k` |
| `from_int(i)` | `i << 32` |
| `ratio(n, d)` | `n / d`를 위 나눗셈 규칙으로. `const fn`. 코드의 십진 상수는 이것으로 쓴다: 0.85 → `Fx::ratio(85, 100)` |
| `floor()` | `raw >> 32` (−∞ 쪽) |
| `ceil()` | `-((-x).floor())` |
| `round()` | `(x + 1/2).floor()`. JS `Math.round`와 같다(−2.5 → −2) |
| 비교·`min`·`max`·`clamp` | raw 정수 비교 |

**반올림 규칙은 하나다**: 곱셈, 나눗셈, `ratio`, `round`, 데이터의 십진수 변환 모두 "정확한 값에 1/2 단위를 더해 내림"
(+∞ 쪽 반올림, half-up). 부호에 따른 분기가 없다.

**넘침.** 조용히 감기는 일이 없어야 한다. 작업 공간 `Cargo.toml`에 `[profile.release] overflow-checks = true`를 둔다
(WASM 빌드에도 적용). 넘침과 0으로 나누기는 버그이고, 두 빌드에서 똑같이 패닉한다.
감김이 뜻인 곳(난수, 해시)만 `wrapping_*`를 명시한다.

**식을 옮기는 규칙.**

- R1. 정수끼리의 식은 `Fx`를 거치지 않는다(거리, 칸 번호, `Math.floor(rng / 3)`, `(i / cols) | 0`).
  음수가 될 수 있는 `Math.floor(a / b)`는 `div_euclid`다(`vision.ts:20,27`).
- R2. 반 칸(x.5)이 나오는 식은 2를 곱한 정수로 계산한다(`deploy.ts:44,51,72,85`).
- R3. 유리수를 정수로 만드는 자리(`Math.round(n / d)`, `Math.floor`, `Math.ceil`)는 정수로 한 번에 계산한다:
  `round_div(n, d) = (2n + d).div_euclid(2d)`. `Fx`로 나눈 뒤 반올림하지 않는다(반올림이 두 번 일어난다).
  정수와 십진 상수의 비교도 분모를 곱해 정수로 한다: `dist > rng * 0.6` → `dist * 10 > rng * 6`.
- R4. `Fx` 식은 TS 식의 연산 순서를 왼쪽부터 그대로 옮긴다. 곱셈·나눗셈마다 반올림하므로 순서가 결과다.
- R5. 정수 × `Fx`는 `mul_int`(정확), `x / 60` 같은 정수 나눗셈은 `div_int`.
- R6. `1e9`, `-1e9`, `1e12`, `Infinity` 같은 보초 값은 쓰지 않는다. `Option`으로 쓴다
  ("아직 최선 없음" = `None`, "갈 수 없음" = `None`).
- R7. 0으로 나눌 수 있는 식은 먼저 막는다. 알려진 자리: `combat.ts:48`의 `Math.min(3, 1 / r)` → `r ≤ 1/3`이면 3.
- R8. `f32`·`f64`는 코어 어디에도 없다(타입, 리터럴, 변환 모두). 화면에 줄 실수는 코어가 정수(raw 또는 반올림한 값)로
  내보내고 JS가 나눈다.
- R9. `usize`는 색인 직전에만 쓴다. 계산과 상태에는 `i32`·`u32`·`i64`·`u16`을 쓴다
  (`usize`는 WASM에서 32비트, 네이티브에서 64비트다).

**누적 값의 단위.**

| 값 (TS 필드) | 코어의 단위·형 | 이유 |
| --- | --- | --- |
| 시각 `t`, `firedAt`·`hitAt`·`fightAt`·`retreatAt`·`fpfAt`·`idUntil`·`revealUntil`, `Mem.t`, `Ghost.t`, `Patrol.t0`·`eta`, `Order.since` | **1/4분 틱**, `i32`. 1분 = 4틱 | 이동이 0.25분 보폭이다(`battle.ts:83`). 처음 값 −99분 = −396틱, −1분 = −4틱 |
| `minute`, `cool`, `setupLeft`, `Mission.delay`·`left`, `wait` | 분·횟수, `i32` | TS에서도 정수다 |
| `delay` (방열 해제 지연) | 틱, `i32` | `emp × 0.5`분 = `emp × 2`틱, 1/4분마다 1틱 준다(`orders.ts:10`, `move.ts:54`) |
| 병력 `str`, 조직력 `org` | `Fx`, 0~100 (%) | 임의의 실수 손실이 쌓인다 |
| 진지 `ent` | **진지 분**, `i32`, 0~540. 단계 = `ent / 180` | 분마다 1 또는 2가 쌓인다(`support.ts:66`). `Math.floor(ent)` → `ent / 180`, `ent >= 2` → `ent >= 360`, 방어측 시작값 3 → 540 |
| 탄약 `ammo` | `Fx` (회) | 보충량 = `supply.div_int(60)`을 분마다 더한다(`support.ts:67`) |
| 이동 진척 `prog`, `stepMin` | `step_el: i32`(이 걸음에 쓴 틱) + `step_min: Fx`(이 걸음에 드는 분). 도착 조건 `Fx::from_int(step_el) >= step_min.mul_int(4)` | `prog += d / stepMin` 누적은 걸음마다 반올림이 쌓인다. 화면에 줄 진척률은 필요할 때 `step_el / (4 × step_min)`으로 계산한다 |
| 손실 `lost`(부대·진영), `Mission.men`·`hit` | `Fx` (명) | `men × loss / 100`이 쌓인다. 점수는 `floor(lost / 800)` |
| 기온 `Wx.temp` | `i32` (반올림한 ℃) | 만들 때 반올림해 둔다(`weather.ts:17`) |
| 확률 | `Fx`, 0~1 | 난수 `unit()`과 바로 비교한다 |
| 경로 비용, 판단용 점수 | `Fx` | 상태에 남지 않는다 |

**값 범위(#47이 옮길 식).** 데모 값으로 내장 AI끼리 36시간 18판을 돌려 잰 값과 식에서 구한 상한이다.

| 값 | 잰 범위 | 식의 상한 | `Fx` 한계 대비 |
| --- | --- | --- | --- |
| 전투력 비 `r` (`combat.ts:25`) | 0.0054 ~ 57.9 | 0 ~ 390 (`A ≤ 19.5`, `D ≥ 0.05`) | 2^31의 1/10⁶ |
| `A`, `D` | 0.054 ~ 11.7, 0.084 ~ 20.5 | 19.5, 29.6 | 〃 |
| 분당 병력 손실 | 최소 0.0025 | 최대 0.42 | 해상도의 10⁷배 |
| 분당 조직력 손실 | 최소 0.0126 | 최대 0.92 | 〃 |
| 걸음 시간 `stepMin` | 1.2 ~ 116.7분 | 약 280분 | — |
| 경로 비용 합 | ≤ 1,100분 | 1,320칸 × 315분 ≈ 4.2×10⁵ | 1/5000 |
| 진영 손실 | ≤ 8,695명 | 편제 전부 14,060명(ija) | 1/10⁵ |
| `men × str` | — | 1,100 × 100 = 1.1×10⁵ | 1/10⁴ |

**근거.** 소수 32비트면 난수(u32 / 2^32)를 정확히 담고, 십진 상수의 변환 오차(≤ 1.2×10⁻¹⁰)와 누적 반올림이
규칙의 어떤 문턱보다 훨씬 작다. `i128` 중간값이면 곱셈에서 넘침을 따질 필요가 없다. 형식이 하나라 규칙이 하나다.

**기각한 후보.**

- `i32` Q16.16: 범위 ±32,768. 경로 비용 합과 진영 손실의 상한이 범위를 넘는다. 난수를 16비트로 잘라야 한다.
- `i64`에 소수 16비트(중간값도 `i64`): 빠르지만 해상도 1.5×10⁻⁵. `0.18 / 60` 같은 상수가 0.2% 어긋나고,
  난수를 정확히 담지 못해 확률 비교용 정수 API를 따로 둬야 한다(규칙이 둘이 된다).
- 십진 스케일(10⁶): 십진 상수는 정확하지만 곱셈 범위가 9.2×10⁶으로 좁고, 난수를 정확히 담지 못한다.
- `fixed` 크레이트: 필요한 연산이 10개 남짓이라 직접 쓰는 쪽이 반올림 규칙을 문서와 1:1로 맞추기 쉽다. 의존성을 늘리지 않는다.
- 부동소수 유지("사칙연산은 IEEE에서 같다"): PRD 7장이 금지한다. `pow`·`cos`는 플랫폼마다 다를 수 있다.

**비용.** `i128` 곱셈·나눗셈은 WASM에서 소프트웨어 루틴이다. 36시간 한 판에 `hexMinutes`가 최대 약 180만 번 불린다.
#47에서 시간을 재고, 목표(네이티브 1초)를 넘으면 걸음 속도 `30 / v`를 경로 탐색마다 미리 계산한다
(연산과 순서가 같으면 결과는 같다). 형식은 바꾸지 않는다.

## 결정 2. `pow(r, ±0.9)`와 `cos`

**`pow`.** 일반 `pow`는 두지 않는다. 쓰이는 지수가 ±0.9뿐이다(`combat.ts:47,48,59`).
`pow09(r)`과 `pow_neg09(r)`만 둔다.

1. 입력을 [2^-16, 2^16]으로 자른다(`r = 0` 포함). 쓰는 자리가 모두 `clamp(c × pow, lo, hi)`이고 실제로 결과가 바뀌는
   구간은 `r` ∈ [0.115, 9.38]이라, 자르기는 결과를 바꾸지 않는다(TS의 `pow(0, -0.9) = Infinity`도 같은 상한에 걸린다).
2. `L = log2(r)`: 소수 40비트 정수. `raw`의 최상위 비트 위치로 정수부 `e`를 얻고, `m = raw << leading_zeros`(Q1.63)를
   40번 제곱한다. `sq = m × m`(`u128`). `sq`의 127번 비트가 1이면 소수 비트 1, `m = sq >> 64`. 아니면 0, `m = sq >> 63`.
   `L = (e << 40) + 소수`.
3. `y = (L × 9) / 10` (0 쪽 버림). 음의 지수는 `-y`.
4. `2^y`: `I = y >> 40`, `F = y & (2^40 − 1)`. `p = 2^63`에서 시작해 `F`의 위에서 `k`번째 비트가 1이면
   `p = (p × C[k]) >> 63`. 결과 = `(p + (1 << (30 − I))) >> (31 − I)`.
5. `C[k] = 2^(2^-k)` (Q1.63, k = 1..40)는 아래 상수다(√2에서 정수 제곱근을 거듭해 얻었다).

```
C[ 1.. 4] 0xB504F333F9DE6484, 0x9837F0518DB8A96F, 0x8B95C1E3EA8BD6E6, 0x85AAC367CC487B14,
C[ 5.. 8] 0x82CD8698AC2BA1D6, 0x8164D1F3BC030772, 0x80B1ED4FD999AB6B, 0x8058D7D2D5E5F6B0,
C[ 9..12] 0x802C6436D0E04F50, 0x8016302F17467627, 0x800B179C82028FCF, 0x80058BAF7FEE3B5C,
C[13..16] 0x8002C5D00FDCFCB6, 0x800162E61BED4A48, 0x8000B17292F702A3, 0x800058B92ABBAE01,
C[17..20] 0x80002C5C8DADE4D6, 0x8000162E44EAF635, 0x80000B1721FA7C17, 0x8000058B90DE7E4C,
C[21..24] 0x800002C5C8678F36, 0x80000162E431DB9F, 0x800000B1721872D0, 0x80000058B90C1AA8,
C[25..28] 0x8000002C5C8605A4, 0x800000162E4300E6, 0x8000000B17217FF8, 0x800000058B90BFDD,
C[29..32] 0x80000002C5C85FE6, 0x8000000162E42FF1, 0x80000000B17217F8, 0x8000000058B90BFB,
C[33..36] 0x800000002C5C85FD, 0x80000000162E42FE, 0x800000000B17217E, 0x80000000058B90BE,
C[37..40] 0x8000000002C5C85E, 0x800000000162E42E, 0x8000000000B17216, 0x800000000058B90A
```

검증 벡터(raw): `r` → `pow09`, `pow_neg09`

| r | r raw | pow09 raw | pow_neg09 raw |
| --- | --- | --- | --- |
| 1 | 4294967296 | 4294967296 | 4294967296 |
| 2 | 8589934592 | 8014692369 | 2301615985 |
| 0.5 | 2147483648 | 2301615985 | 8014692369 |
| 0.115 | 493921239 | 613179910 | 30083738500 |
| 1.5 | 6442450944 | 6186456940 | 2981794629 |
| 3 | 12884901888 | 11544336851 | 1597904177 |
| 9.38 | 40286793236 | 32206417298 | 572766101 |
| 58 | 249108103168 | 165975908858 | 111141094 |
| 390 | 1675037245440 | 922397267143 | 19998698 |
| 0 (→ 2^-16) | 0 | 198668 | 92852114613558 |
| 2^16 | 281474976710656 | 92852114613558 | 198668 |

**오차 한계.** `Math.pow`와 견준 값이다.

- 유효 구간 `r` ∈ [0.1, 10] (100만 점): 절대 오차 ≤ 1.25×10⁻¹⁰ = 0.54 × 2^-32. 사실상 마지막 자리 반올림이다.
- 자른 구간 전체 [2^-16, 2^16] (340만 점): |오차| ≤ 2^-32 + 2^-39 × |참값|.
- 손실식에 미치는 영향: `clamp(7 × r^0.9, 1, 35) × k × 0.6`에서 분당 병력 10⁻¹¹ 미만.
- 조밀한 구간에서 단조 증가를 확인했다.

**`cos`.** 일반 `cos`는 두지 않는다. 쓰는 곳은 `weather.ts:11`의 `f = 0.5 − 0.5·cos(2π(h − 3) / 24)` 하나이고
`h = (6 + 3i) % 24`라 입력이 0, 3, …, 21시 여덟 개뿐이다. `f`를 8칸 표로 둔다(색인 `h / 3`, raw, 오차 ≤ 2^-33):

```
[628983398, 0, 628983398, 2147483648, 3665983898, 4294967296, 3665983898, 2147483648]
```

**기각한 후보.** 구간 표 + 선형 보간(옥타브당 64칸이면 상대 오차 2.7×10⁻⁶, 표를 부동소수로 만들어야 한다) ·
CORDIC이나 급수로 일반 `cos`·`pow` 구현(쓰는 입력이 8개와 지수 하나라 필요 없다) · 지수를 바꿔 제곱근으로 계산(규칙이 바뀐다) ·
부동소수 연산을 정수로 흉내(코어에 부동소수의 뜻을 영영 남긴다).

새 규칙이 다른 지수나 일반 삼각함수를 쓰게 되면 이 문서를 고친다.

## 결정 3. 시드 난수

Mulberry32(`rng.ts`)를 그대로 쓴다. 상태는 `u32` 하나다.

```rust
pub fn next_u32(&mut self) -> u32 {
    self.0 = self.0.wrapping_add(0x6D2B_79F5);
    let a = self.0;
    let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
    t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
    t ^ (t >> 14)
}
```

| TS | 코어 | 일치 |
| --- | --- | --- |
| `rand(s)` ([0,1) 실수) | `rng.unit() -> Fx` = `Fx::from_raw(next_u32() as i64)` | u32 / 2^32와 정확히 같은 값 |
| `rand(s) * x`, `(rand(s) - 0.5) * 2` | `rng.unit() * x` (정수 `x`면 `mul_int`) | `Fx` 반올림(2^-33)까지 |
| `(rand(s) * n) \| 0` | `rng.below(n)` = `((next_u32() as u64 * n as u64) >> 32) as u32` | 정확히 같다 |
| `rand(s) < p` | `rng.chance(p)` = `unit() < p` | `p`의 변환 반올림 때문에 한 번에 2^-32 이하의 확률로만 다르다 |

- **난수를 부르는 횟수와 순서는 규칙이다.** 단락 평가를 그대로 옮긴다:
  `a || rand() < p`는 `a`가 거짓일 때만 난수를 쓴다(`combat.ts:52`, `weather.ts:15`).
- **시드.** `Rng::from_seed(seed: u32)`: 0이면 12345, 아니면 그대로(`battle.ts:46`의 `(seed || 12345) | 0`).
  경계는 시드를 `u32`(하위 32비트)로 넘긴다. 그대로 두는 이유: 바꾸면 TS와의 날씨 대조가 시드 0에서 깨지고, 얻는 것이 없다.
  시드 0과 12345의 전투가 같다는 점은 받아들인다.
- 검증 벡터(처음 네 값): 시드 1 → 2693262067, 11749833, 2265367787, 4213581821 ·
  시드 12345 → 4207900869, 1317490944, 2079646450, 3513001552.
- 코어에는 시드 없는 난수, 현재 시각, 해시 무작위화가 없다.

**기각한 후보.** 다른 생성기(SplitMix64 등): TS와 정확히 맞출 수 있는 영역(날씨, 편성 표본)을 잃는다 ·
16비트 `Fx` 반환: 확률 비교가 TS와 2^-16 단위로 어긋난다.

## 결정 4. 상태 직렬화와 해시

**정규 바이트.** 같은 상태는 언제나 같은 바이트열이다.

| 형 | 바이트 |
| --- | --- |
| `u8`·`i8`·`bool` | 1바이트. `bool`은 0 또는 1 |
| `u16`·`i16`·`u32`·`i32`·`i64`·`u64` | 고정 폭 리틀엔디언 |
| `Fx` | raw `i64` 리틀엔디언 |
| 값 없는 열거형 | `u8` 번호. 번호는 `#[repr(u8)]`로 코드에 못 박고, 새 값은 끝에만 더한다 |
| 값 있는 열거형 (`Order`) | `u8` 번호 + 필드 |
| `Option<T>` | 0, 또는 1 + `T` |
| `Vec<T>`·슬라이스 | `u32` 개수 + 원소 순서대로 |
| 문자열 | `u32` 바이트 수 + UTF-8 |
| 구조체·튜플 | 필드를 선언한 순서대로 이어 붙인다. 이름·패딩 없음 |
| 삽입 순서 맵 | (키, 값) 쌍의 `Vec`와 같다(들어 있는 순서) |
| `BTreeMap` | 키 오름차순 (키, 값) 쌍의 `Vec`와 같다 |

- 상태의 맨 앞에 `b"DCPS"`와 형식 번호 `u16`을 둔다. 필드를 더하거나 순서를 바꾸면 형식 번호와 규칙 판을 올린다.
- 필드 순서의 원본은 코드의 구조체 선언이다. 상태 구조체는 `types.ts:49-72`의 순서를 따른다.
- `usize`는 직렬화하지 않는다. 부동소수는 없다.
- **넣는 것**: 난수 상태를 포함한 전투 상태 전부(진영별 시야 장부 포함, #48). `vis`도 넣는다(분 사이에 `orderFire`가 읽는다).
- **넣지 않는 것**: 전장·편제 데이터, 내장 AI 기록과 사건 기록(`aiLog`, `log`), 순수 메모(시야선 메모).
  부대의 편제 항목은 항목 번호(`u8`)로 적는다.
- 저장·복원은 이 바이트열이다. 복원은 남는 바이트나 모르는 번호를 오류로 돌려준다.

**해시.** 상태 해시 = SHA-256(정규 바이트), 소문자 16진 64자. `sha2`는 이미 의존성이다.
`std::hash::Hash`로 상태 해시를 만들지 않는다(`usize`·문자열의 해시가 플랫폼과 버전에 따라 다르다).

**컨테이너.**

- `HashMap`·`HashSet`은 코어에서 쓰지 않는다(순회 순서가 실행마다 다르다).
- 순서가 결과에 닿으면 **삽입 순서를 지키는 맵**(`Vec<(K, V)>` 기반, 지워도 순서 유지)을 쓴다. JS `Map`과 같은 뜻이다.
  `mem`이 여기에 든다: 포착이 끊긴 접촉이 `mem`의 순서대로 잔상이 되고(`vision.ts:32`),
  내장 AI가 잔상의 순서를 읽는다(`ai.ts:59,67`).
- 순서가 결과에 닿지 않으면 부대 번호로 색인한 배열이나 `BTreeMap`을 쓴다.
  `seen`(조회만 한다) → 부대 번호 색인 배열 · `aiTgt` → 부대 번호 색인 배열 · `Mission.hit` → `BTreeMap`.

**기각한 후보.** TS처럼 JSON 문자열을 해시(수의 문자열 표기와 키 순서에 기댄다) · serde + postcard/bincode
(필드 순서가 암묵적이고, 해시가 외부 크레이트의 형식에 묶인다) · cyrb53(53비트 비암호 해시, TS와 값이 같아질 수도 없다) ·
BLAKE3·xxHash(새 의존성).

## 결정 5. 정렬, 동점, 힙

- 정렬은 `sort_by`·`sort_by_key`(안정)만 쓴다. `sort_unstable*`는 쓰지 않는다. JS의 `sort`도 안정이라 동점의 순서가 같다.
  비교 키는 정수나 `Fx`다. 자리: `deploy.ts:47`(목표를 점수 내림차순, 세 전장 모두 동점이 있다), `ai.ts:33,58,79`.
- "가장 좋은 것 고르기"는 TS의 비교 연산자를 그대로 옮긴다. `s > bs`면 **처음 나온 최댓값**이, `d < bd`면
  **처음 나온 최솟값**이 이긴다. `>=`·`<=`로 바꾸지 않는다.
- 순회 순서는 규칙이다: 부대는 번호 `n` 오름차순, 칸은 번호 오름차순, 진영은 공격측 → 방어측,
  이웃 칸은 `hex.ts:16`의 순서(홀수 행 `[+1,0] [-1,0] [0,-1] [+1,-1] [0,+1] [+1,+1]`,
  짝수 행 `[+1,0] [-1,0] [-1,-1] [0,-1] [-1,+1] [0,+1]`, 전장 밖은 뺀다).
- 경로 탐색의 힙은 `move.ts:32-33`의 이진 힙을 그대로 옮긴다(비용만 비교, 올릴 때 부모가 `<=`면 멈춤,
  내릴 때 왼쪽·오른쪽 순으로 `<` 비교). `std::collections::BinaryHeap`은 쓰지 않는다(같은 비용의 순서가 정해져 있지 않다).
  완화 조건 `nd < D[j]`와 건너뛰기 `d > D[i]`도 그대로다.

**기각한 후보.** (비용, 칸 번호) 전순서로 `BinaryHeap` 사용: 힙 구현에 기대지 않아 깔끔하지만 같은 비용의 경로 선택이
TS와 달라진다 · 불안정 정렬 + 전순서 키: 자리마다 키를 새로 설계해야 한다.

## 결정 6. 시야선은 정수 유리수로 정확히 계산한다

`hex.ts:25-37`의 식을 그대로, 오프셋 10⁻⁶도 그대로(`K = 10^6`), 분모를 통분한 정수로 계산한다.
`N = dist(a, b)`, 걸음 `i = 1..N−1`에서

- `Dn = K·N`, `Xn = (cx[a]·K + 1)(N − i) + cx[b]·K·i`, `Zn`도 같은 꼴, `Yn = −Xn − Zn`
- 반올림 `rx = (2·Xn + Dn).div_euclid(2·Dn)` (`rz`, `ry`도 같다), 편차 `dx = |rx·Dn − Xn|` (`dy`, `dz`도 같다)
- `dx > dy && dx > dz`면 `rx = −ry − rz`, 아니고 `dy <= dz`면 `rz = −rx − ry` (TS와 같은 연산자)
- 고도: `el[칸]·N > (el[a] + 8)·N + (el[b] − el[a])·i + 10·N`이면 막힌다

`a > b`면 바꾼다(TS와 같다). 모든 값이 `i64`에 든다.

**TS와의 차이.** 전장마다 전체 칸 쌍의 약 0.08%가 다르다(다부동 759, 백마고지 640, 횡성 685 / 각 870,540쌍).
다른 쌍은 모두 선이 칸 변의 한가운데를 지나 `dx = dz`가 정확히 같아지는 경우다. TS는 여기서 부동소수 오차의 방향에 따라
x를 고치기도 z를 고치기도 한다. 코어는 식에 적힌 대로(동률이면 `else` 쪽) 늘 같은 쪽을 고친다.
동률일 때 x를 고치는 규칙은 TS와 더 많이 다르다(2,009 / 3,006 / 2,708쌍).

**기각한 후보.** 부동소수 연산을 정수로 흉내 내 TS와 한 쌍도 다르지 않게(코어에 IEEE 반올림을 구현해야 한다) ·
TS로 만든 시야선 표를 데이터로 싣기(#55에서 TS 엔진이 없어지면 표를 다시 만들 수 없다).

## 금지 목록과 강제하는 곳

| 금지 | 강제 |
| --- | --- |
| 부동소수 연산 | `crates/core/Cargo.toml`의 `[lints.clippy] float_arithmetic = "deny"`, `engines` 검사의 `cargo clippy` |
| `f32`·`f64`, `HashMap`·`HashSet`, `sort_unstable`, `std::time`, `BinaryHeap` | `engines` 검사의 `grep` (`crates/core/src`에서 한 건도 없어야 한다) |
| 조용한 넘침 | `overflow-checks = true` |
| 네이티브와 WASM의 차이 | `engines` 검사의 해시 대조 |

## 적용 표: TS의 자리 → 규칙

| TS | 옮기는 법 |
| --- | --- |
| `combat.ts:11` `eff` | `Fx`. `str / 100` → `div_int(100)`, 순서 그대로(R4) |
| `combat.ts:16-24` `A`, `D` | `Fx` 곱. 계수는 상수 표의 `Fx::ratio`. `d.t.ha / (a.t.arm * 8)` → `div_int` |
| `combat.ts:22` `Math.floor(d.ent)` | `ent / 180` (정수) |
| `combat.ts:25` `A / Math.max(0.05, D)` | `Fx` 나눗셈. 분모는 0.05 이상이다 |
| `combat.ts:35-37` 후퇴 점수 | `Fx`. 난수는 `unit()`. 처음 나온 최댓값, 시작값은 `None`. 끝의 `bs < 3` 비교는 그대로 |
| `combat.ts:43` `k` | `(ratio(8,10) + unit() * ratio(4,10)).div_int(60)` |
| `combat.ts:47,48,59` | `pow09`, `pow_neg09`. `Math.min(3, 1 / r)`는 R7 |
| `combat.ts:52` | `d.org < hold \|\| chance(...)`. 단락 평가 유지 |
| `move.ts:13,14,19` `Infinity` | `Option<Fx>` |
| `move.ts:16-27` | `Fx`. 계수는 상수 표. `30 / v`, 고도차 × 계수 |
| `move.ts:32-33` | 같은 힙(결정 5) |
| `move.ts:42` `1e12` | 못 간 칸 = `None` |
| `move.ts:54` `u.delay -= d` | 틱 단위 `delay -= 1` |
| `move.ts:60` `3 + rand * 4` | `Fx` |
| `move.ts:65` `c *= 2`, `move.ts:45` `c *= 2` | `mul_int(2)` |
| `move.ts:66-69` `prog`, `stepMin` | `step_el`, `step_min`과 도착 조건(단위 표) |
| `support.ts:17-21` 표적 점수 | `Fx`. `s > bs`(시작 0), `bs >= 1.5` |
| `support.ts:34` | `chance(ratio(6, 100))`, 15분 = 60틱 |
| `support.ts:37-38` | `Fx`, 왼쪽부터. `Math.floor(e.ent)` → `ent / 180` |
| `support.ts:52` `pr` | `Fx` 합 뒤 `chance(pr)` |
| `support.ts:64-67` | `org += ratio(rec, 60)` · `ent += e`(분, 상한 540) · `ammo += supply.div_int(60)` |
| `vision.ts:8` | `max(1, (spot × 밤 계수 × 날씨 계수).round())` |
| `vision.ts:20,27` | `(eo − el).div_euclid(100)`을 0~2로 자른다 |
| `vision.ts:28` `Math.ceil(ef / 2)` | `(ef + 1).div_euclid(2)` |
| `vision.ts:15,30,32` | `seen` = 배열, `mem` = 삽입 순서 맵(결정 4) |
| `vision.ts:40`, `units.ts:12` | `men` = `str.raw × men`을 `100 × 2^32`로 `round_div`(R3). `ap` = `round_div(men, 100) × 100` |
| `units.ts:19,21` 손실 | `loss.mul_int(men).div_int(100)`. 와해 가산의 `× 0.5` → `div_int(2)` |
| `ai.ts:30` 목표 점수 | 10을 곱한 정수: `vp·30 − dist·5 − cnt·25` |
| `ai.ts:33,58,79` | 안정 정렬(결정 5) |
| `ai.ts:40` | `min(100, ratio(ap × 100, men))` |
| `ai.ts:53-54` `thr` | `Fx`. `N.night > 1.1` → `> ratio(11, 10)` |
| `ai.ts:58` | `dist × 10 > rng × 6`, `rng / 3`(정수) |
| `ai.ts:59,69` | `chance(ratio(12, 100))`, `below(len)`, `below(7)` |
| `battle.ts:46` | `Rng::from_seed` |
| `battle.ts:83` | 1분 = 4틱의 정수 반복. `1e-9` 비교는 없어진다 |
| `battle.ts:90` | `lost.raw / (800 << 32)` (정수 내림) |
| `battle.ts:137-147` | 정규 바이트 + SHA-256(결정 4) |
| `weather.ts:11` | 8칸 표(결정 2) |
| `weather.ts:22` | `틱 / 240`(시), `틱 / 720`(날씨 구간) |
| `deploy.ts:44` `dist + 0.5` | `2·dist + 1`(R2) |
| `deploy.ts:50,62,75` `Math.round(유리수)` | `round_div`(R3) |
| `deploy.ts:80` 점수 | 10을 곱한 정수: `vp·30 − cnt·26 − 3` |
| `hex.ts:25-37` | 결정 6 |
| `hex.ts:39` `ix` | 반 칸이 들어오면 2배 값 `q2`를 받아 `(q2 + 1).div_euclid(2)` |

## 결과

- TS 엔진과 정확히 같은 것: 거리, 전장 준비, 편성, 편제 만들기, 자동 배치, 배치 가능 판정, 난수 열, 날씨(시험한 시드 전부).
- TS와 다른 것과 원인: 시야선(변 한가운데 동률, 약 0.08%), 이동 도착(TS가 걸음의 약 12%에서 1/4분 늦다),
  진지 단계(TS가 1분 늦다), 그 밖은 2^-32 수준의 반올림. 전투는 난수 흐름이 한 번 갈리면 달라지므로 #47은 통계로 대조한다.
- 이 문서의 수 형식, 반올림, 정규 바이트, `pow` 상수, 시야선 동률 규칙을 바꾸면 상태 해시가 바뀐다. 규칙 판을 올려야 한다.
````

ADR 초안의 수치 출처: 값 범위·오차·차이 건수는 전부 **measured**(9장). `combat.ts`의 유효 구간 [0.115, 9.38]은 `clamp(7·r^0.9, 1, 35)`와 `clamp(7.5·r^-0.9, 1, 30)`에서 구한 **inferred**. 식의 상한은 `nations.json` 값 범위(sa ≤ 12, df ≤ 10, men ≤ 1100, night ≤ 1.25)에서 구한 **inferred**.

---

## 2. design_note

### data_shape

모듈 배치(`crates/core/src/`). TS의 파일 구성을 따른다. 한 파일 300줄을 넘길 것은 `deploy.rs` 정도다(TS 89줄이 조밀하다, **guess**).

| 파일 | 내용 | TS 대응 |
| --- | --- | --- |
| `fx.rs` | `Fx`, `round_div`, `pow09`, `pow_neg09` | `num.ts` |
| `rng.rs` | `Rng` | `rng.ts` |
| `canon.rs` | `Canon` 트레이트(쓰기만), 기본형 구현, `sha256_hex` | `battle.ts:140-147`의 자리 |
| `types.rs` | 열거형과 데이터 구조체 | `types.ts:3-34` |
| `data.rs` + `data_demo.rs`(생성물) | `DataSet`, `DEMO` | `data/*.ts`, `data/*.json` |
| `hex.rs` | `Map`, `prep_map`, `dist`, `los`, `ix`, `ix2` | `hex.ts` |
| `weather.rs` | `gen_weather` | `weather.ts:8-20` |
| `deploy.rs` | `ai_pick`, `build_roster`, `zone`, `passable`, `can_place`, `auto_deploy` | `deploy.ts` |
| `probe.rs` | `core_hashes()` | 새로 만듦(engines용) |
| `lib.rs` | 모듈 선언, WASM 내보내기 `coreHashes` | `smoke_hash`를 대체 |

`units.ts`의 나머지(`own`, `hurt`, `kill`, `capture`)와 `weather.ts:22`의 `setEnv`는 전투 상태를 읽으므로 #47의 몫이다. 이슈 #46의 "`units`(편제 만들기)"는 `buildRoster`이고 `deploy.ts:17`에 있다.

핵심 타입과 시그니처:

```rust
// fx.rs
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Default, Debug)]
pub struct Fx(i64);
impl Fx {
    pub const ZERO: Fx; pub const ONE: Fx; pub const HALF: Fx;
    pub const fn from_raw(raw: i64) -> Fx;   pub const fn raw(self) -> i64;
    pub const fn from_int(i: i32) -> Fx;     pub const fn ratio(n: i64, d: i64) -> Fx;
    pub fn mul_int(self, k: i64) -> Fx;      pub fn div_int(self, k: i64) -> Fx;
    pub fn floor(self) -> i64;  pub fn ceil(self) -> i64;  pub fn round(self) -> i64;
}
// + Add, Sub, Neg, Mul<Fx>, Div<Fx>, AddAssign, SubAssign
pub fn round_div(n: i64, d: i64) -> i64;          // JS Math.round(n / d), d > 0
pub fn pow09(r: Fx) -> Fx;  pub fn pow_neg09(r: Fx) -> Fx;

// rng.rs
pub struct Rng(u32);
impl Rng {
    pub fn from_seed(seed: u32) -> Rng;  pub fn from_state(s: u32) -> Rng;  pub fn state(&self) -> u32;
    pub fn next_u32(&mut self) -> u32;   pub fn unit(&mut self) -> Fx;
    pub fn below(&mut self, n: u32) -> u32;  pub fn chance(&mut self, p: Fx) -> bool;
}

// canon.rs
pub trait Canon { fn put(&self, out: &mut Vec<u8>); }
pub fn sha256_hex(bytes: &[u8]) -> String;

// types.rs — 번호는 못 박는다
#[repr(u8)] pub enum Side { Attacker = 0, Defender = 1 }
#[repr(u8)] pub enum NationId { Rok = 0, Kpa = 1, Pva = 2, Ija = 3 }
#[repr(u8)] pub enum MapId { Dabu = 0, Baek = 1, Hoeng = 2 }
#[repr(u8)] pub enum UnitKind { Inf = 0, Art, Mor, Arm, Rec, Eng, At, Hq }
#[repr(u8)] pub enum Mobility { Foot = 0, Truck, Horse, Track }
#[repr(u8)] pub enum WxKind { Clear = 0, Cloud, Rain, Storm, Snow, Fog }
pub struct UnitItem {
    pub id: &'static str, pub n: &'static str, pub un: &'static str, pub t: UnitKind, pub sz: &'static str,
    pub cnt: u8, pub men: i32, pub sa: Fx, pub ha: Fx, pub df: Fx, pub arm: u8, pub mv: Mobility,
    pub vr: Fx, pub vo: Fx, pub emp: i32, pub spot: i32, pub rng: i32, pub fp: Fx, pub ammo: i32,
    pub cost: i32, pub max: u8, pub d: &'static str,
}
pub struct Nation { /* key, name, force, era, div, regs: &'static [&'static str],
    night: Fx, supply: Fx, stealth: i32, mtnf: Fx, nmove: bool, hold: i32,
    blurb, traits, items: &'static [UnitItem], ai: &'static [u8] (items의 번호) */ }
pub struct Climate { pub hi: i32, pub lo: i32, pub wet: Fx, pub keep: Fx, pub heavy: Fx, pub fog: Fx, pub txt: &'static str }
pub struct Scenario { /* date: [i32; 3], nf: u8, nt: u8, snow: bool, pair: [NationId; 2], clim, hist */ }
pub struct WxDef { pub n: &'static str, pub spot: Fx, pub art: Fx }
pub struct Wx { pub k: WxKind, pub temp: i32, pub h: u8 }
pub struct Objective { pub n: &'static str, pub q: i32, pub r: i32, pub vp: i32 }
pub struct RawMap { /* id, name, sub, date, cols, rows, el: &'static [i16],
    ter, st, rd: &'static str (칸마다 숫자 한 글자), objs: &'static [Objective], towns: &'static [(i32, i32)] */ }

// data.rs
pub struct DataSet { pub nations: &'static [Nation], pub scenarios: &'static [Scenario],
                     pub wx: &'static [WxDef], pub maps: &'static [RawMap] }
pub static DEMO: DataSet;                        // data_demo.rs (생성물)

// hex.rs
pub struct Map { /* raw: &'static RawMap, n, el: Vec<i16>, ter/st/rd/town: Vec<u8>,
                    cx, cz: Vec<i16>, nb: Vec<Vec<u16>>, obj_idx: Vec<u16> */ }
pub fn prep_map(raw: &'static RawMap) -> Map;
pub fn dist(m: &Map, a: usize, b: usize) -> i32;
pub fn los(m: &Map, a: usize, b: usize) -> bool;  // 순수 함수. 메모 없음
pub fn ix(m: &Map, q: i32, r: i32) -> usize;      pub fn ix2(m: &Map, q2: i32, r: i32) -> usize;

// weather.rs
pub fn gen_weather(scn: &Scenario, rng: &mut Rng, turns: usize) -> Vec<Wx>;

// deploy.rs
pub fn ai_pick(n: &Nation, credits: i32) -> Vec<u8>;        // n.items와 같은 순서의 수량
pub struct RosterEntry { pub item: u8, pub name: String, pub grp: String }
pub fn build_roster(n: &Nation, picks: &[u8]) -> Vec<RosterEntry>;   // 본부는 늘 하나
pub fn zone(m: &Map, side: Side) -> (i32, i32);
pub fn passable(m: &Map, t: &UnitItem, i: usize) -> bool;
pub fn can_place(m: &Map, side: Side, t: &UnitItem, i: usize, occ: &[u8]) -> bool;
pub fn auto_deploy(m: &Map, side: Side, items: &[&UnitItem]) -> Vec<i32>;   // -1 = 자리 없음

// probe.rs
pub fn core_hashes() -> String;                   // "이름 해시\n" 8줄
```

능력치 가운데 `sa`·`ha`·`df`·`fp`·`vr`·`vo`를 `Fx`로 둔 이유: 식에서 곱셈으로만 쓰이고(`combat.ts:16,23`, `support.ts:38`, `move.ts:16,19`), `vr`·`vo`에는 지금도 4.5, 2.4, 3.5가 있다(`nations.json`, measured). 수량·칸·분·명·비용은 정수다.

**데이터 적재 방식(권장): Node 스크립트가 Rust 소스를 만들고, 그 파일을 커밋한다.**

- `scripts/gen-core-data.mjs`가 `src/engine/data/{nations,scenarios,weather}.json`과 `maps/*.json`을 읽어 `crates/core/src/data_demo.rs`를 쓴다. `--check`를 주면 파일을 쓰지 않고 지금 파일과 다르면 실패한다(engines 검사에서 부른다).
- 십진수 → `Fx`는 스크립트가 **문자열에서 정확히** 바꾼다: `String(x)`를 정수부·소수부로 나눠 `BigInt`로 `(2·num·2^32 + den) / (2·den)`. JS 실수 곱셈을 쓰지 않는다(9장의 `wx.mjs`가 같은 방식으로 날씨를 TS와 맞췄다, measured).
- 구조체 리터럴을 **필드 이름과 함께** 쓴다(`Nation { key: NationId::Rok, night: Fx::from_raw(3435973837), .. }`). 필드가 빠지거나 형이 틀리면 컴파일이 실패한다.
- 넣지 않는 필드: 전장의 `lat`·`lon`·`zmin`·`zmax`(실수), `pph`·`pxw`·`pxh`·`roads`·`labels`(그리기 전용). 가짜 서버도 이 필드를 읽지 않는다(`src/api/fake/data.ts:81-97`, measured: `src/api/fake`에 `.labels`·`.roads`·`.lat` 사용 0건). 나머지 문자열(이름, 설명, 연혁)은 넣는다: #49가 카탈로그와 전장 자료를 코어에서 받아야 한다(#49 본문).
- 코어의 의존성 추가 **없음**. WASM에 JSON 파서가 들어가지 않고, 코어에 부동소수 파싱 코드가 없다.
- 규칙 함수는 `&Nation`·`&Map`·`&Scenario`를 **인자로 받는다**. 함수 안에서 `DEMO`를 직접 읽지 않는다. 그래야 나중에 데이터가 런타임에 들어와도(#53, M3의 DB 카탈로그) 함수 시그니처가 그대로다. 런타임 데이터는 `Box::leak`으로 `&'static`을 만들면 형을 바꾸지 않아도 된다(**inferred**).

### state_owners

#46에는 전투 상태가 없다. 있는 것만 적는다.

| 상태 | 주인 | 비고 |
| --- | --- | --- |
| 난수 상태 `Rng(u32)` | 부르는 쪽(#47부터 전투 상태의 한 필드) | 코어에 전역 난수 없음 |
| 데이터 `DEMO` | `data_demo.rs`의 불변 `static` | 바꾸는 코드 없음 |
| 준비한 전장 `Map` | 부르는 쪽(테스트, `probe`, #47의 전투) | `prep_map`은 매번 새 값을 만든다 |
| 자동 배치의 점유 표 `occ` | `auto_deploy` 안의 지역 변수 | TS와 같다(`deploy.ts:40`) |
| 시야선 메모 | **#46에는 없음.** #47에서 전투가 갖는 캐시로 두고 상태·해시에서 뺀다 | TS는 `EngineMap.los`(`types.ts:38`) |
| 대조 자료 파일 | `src/engine/core-fixtures.test.ts`(만들고 검사) | Rust 테스트는 읽기만 |
| `data_demo.rs` | `scripts/gen-core-data.mjs` | 손으로 고치지 않는다(파일 첫 줄에 적는다) |

코어에 `static mut`, `thread_local`, `OnceLock` 같은 바뀌는 전역을 두지 않는다.

### boundary

- **화면·가짜 서버와의 경계는 #46에서 건드리지 않는다.** `src/api/**`, `src/components/**`, `app/**` 변경 0건이어야 한다. TS 엔진(`src/engine`)도 테스트 파일 하나를 더하는 것 말고는 그대로다(#55까지 기준이다, #45).
- 빌드·테스트 때만 생기는 연결 셋: ① JSON → `data_demo.rs`(Node 스크립트), ② TS 엔진 → 대조 자료 JSON → Rust 테스트, ③ 네이티브 예제 `core_hashes` ↔ WASM `coreHashes()`(engines).
- WASM 내보내기는 `coreHashes(): string` 하나(`smokeHash`를 대체, `crates/core/src/lib.rs:37-41`). 그 밖의 JS 경계(구조체 주고받기, 브라우저용 빌드)는 #49다.

### candidates

모듈 경계를 넘는 결정마다 후보와 기각 이유.

**C1. 데이터를 코어에 넣는 법**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| A. Node 스크립트가 Rust 소스 생성, 커밋 | **권장** | 의존성 0, 파서 0, 컴파일러가 필드를 검사, 리뷰어가 값을 본다. 선례: `scripts/extract-demo-data.mjs`(생성 스크립트 + 생성물 커밋 + 대조 테스트) |
| B. `build.rs` + `serde_json`(빌드 의존성) | 기각 | 커밋할 생성물은 없지만, 테스트하기 어려운 빌드 스크립트가 생기고 빌드 의존성이 는다. 십진수 정확 변환을 Rust로 또 써야 한다 |
| C. 런타임에 `serde_json`으로 `include_str!` 파싱 | 기각 | 코어·WASM에 serde와 부동소수 파싱이 들어온다. `0.8`을 `Fx`로 바꾸려면 부동소수 연산이 필요해 수용 기준 1과 부딪힌다 |
| D. 정규 바이트 묶음을 `include_bytes!`로 싣고 디코드 | 기각(지금은) | 런타임 전달이 공짜로 되지만 스키마가 JS 인코더와 Rust 디코더 두 곳에 생긴다. 런타임 전달이 실제로 필요해질 때(M3) 더한다 |

**C2. 정규 바이트 구현**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| 손으로 쓴 `Canon::put` | **권장** | 형식이 ADR에 닫혀 있다. #46은 쓰기만 필요하다(읽기는 #47의 저장·복원에서 더한다) |
| serde + postcard | 기각 | 코어에 proc-macro 의존성, 필드 순서가 암묵적, 해시가 크레이트 형식에 묶인다 |

**C3. 대조 자료를 뽑는 법**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| vitest 테스트가 만들고(환경 변수) 평소에는 검사 | **권장** | 새 실행 수단이 없다. `npm run test`가 "자료가 지금 TS 엔진과 같다"를 늘 증명한다 |
| 독립 Node 스크립트 | 기각 | TS 엔진은 확장자 없는 import와 JSON import를 써서 `node`로 바로 못 돌린다(9장에서 로더 훅을 따로 써야 했다, measured) |
| Rust가 기대값을 스스로 생성 | 금지 | 지시서: 기대값은 TS 엔진에서 온다 |

**C4. engines에서 해시를 얻는 법**

| 후보 | 판정 | 이유 |
| --- | --- | --- |
| 코어 안 `probe::core_hashes()`를 네이티브 예제와 WASM 내보내기가 함께 부름 | **권장** | 지금 `smoke_hash` 구조 그대로다(`scripts/engines.sh:7,11`). 두 빌드가 같은 코드를 돈다 |
| `cargo test`를 WASM에서도 실행(wasm-bindgen-test) | 기각 | 새 도구와 CI 설치가 필요하다. 대조 자료 파일을 WASM 테스트에 실어야 한다 |
| JS가 WASM 함수를 하나씩 불러 해시 | 기각 | #49의 JS 경계를 미리 만들어야 한다 |

**C5. WASM 경계의 위치**: 지금처럼 `crates/core` 안(`cfg(target_arch = "wasm32")`) vs 별도 크레이트. #46은 지금 구조를 유지한다(내보내기 하나뿐). #49에서 serde가 필요해지면 경계를 별도 크레이트로 빼는 쪽을 권한다(코어의 부동소수 금지와 의존성 0을 지킬 수 있다). 결정은 #49의 몫으로 넘긴다.

**C6. 시야선 메모**: `Map` 안에 `RefCell` vs 부르는 쪽이 가진 캐시. #46은 메모 없이 순수 함수로 둔다(테스트와 probe에는 충분하다). #47이 시야 계산의 속도를 보고 정한다.

### decomposition

- **blocking_first**: U0 → U1 → U2 → U3 → U4. 이 순서가 뒤 전부를 막는다.
- **independent_streams**: 없음(구현자 1명). U6·U7·U8은 서로 기대지 않지만 한 사람이 차례로 한다.
- **shared_mutable_state**: `crates/core/Cargo.toml`, `lib.rs`, `scripts/engines.sh`, 대조 자료 테스트 파일. 한 작업자가 한 작업 트리에서 다룬다.
- **why_this_split**: 단위마다 그 단위만 보는 검사가 있고, 대조 자료(U4)가 Rust 구현보다 먼저 있어 실패하는 테스트에서 시작한다.

| 단위 | 내용 | 이 단위의 검사 |
| --- | --- | --- |
| U0 | ADR 파일, `Cargo.toml`의 `[lints.clippy]`·`overflow-checks`, clippy 설치(로컬·CI), `engines.sh`의 clippy·grep 줄 | 부동소수 한 줄을 임시로 넣어 clippy가 실패하는 출력(커밋하지 않음) |
| U1 | `fx.rs` (`Fx`, `round_div`, `pow09`, `pow_neg09`) | ADR의 검증 벡터, 음수 반올림 사례, `ratio` 사례(0.8 → 3435973837, −2.5 → −10737418240, 1/3 → 1431655765) |
| U2 | `rng.rs` | ADR의 벡터, 시드 0 = 12345 |
| U3 | `canon.rs` | 기본형 바이트 사례, SHA-256 알려진 값 |
| U4 | `src/engine/core-fixtures.test.ts` + 대조 자료 커밋 | `npm run test`(자료 = TS 엔진) |
| U5 | `types.rs`, `data.rs`, `scripts/gen-core-data.mjs`, `data_demo.rs` | `data.json` 대조, `--check` |
| U6 | `hex.rs` | 전장 준비 배열, 거리 9000쌍 정확 일치, 시야선 차이 건수 |
| U7 | `weather.rs` | 날씨 300건 정확 일치(난수 상태 포함) |
| U8 | `deploy.rs` | 편성, 편제, 배치 가능, 자동 배치 정확 일치 |
| U9 | `probe.rs`, `examples/core_hashes.rs`, WASM `coreHashes`, `engines.sh`, 기준 해시 파일, `ci.yml:44` | `npm run engines` |
| U10 | 다섯 검사 전체, 시야선·날씨 차이 표를 보고서에 | typecheck, lint, test, engines, e2e |

---

## 3. 대조 자료 계획

**만드는 곳**: `src/engine/core-fixtures.test.ts`(vitest). `UPDATE_CORE_FIXTURES=1`이면 파일을 쓰고, 아니면 계산한 값과 파일을 `toEqual`로 견준다. `src/engine`의 테스트는 `node:fs`를 쓸 수 있다(`eslint.config.mjs:77-87`, 선례 `data.test.ts:1`). TS 엔진이 없어지는 #55에서 이 테스트도 지우고, 자료 파일은 고정된 기준으로 남긴다.

**두는 곳·형식**: `crates/core/tests/fixtures/*.json`. 정수와 문자열만 쓴다(실수 없음). `Fx` 기대값은 raw 정수다. Rust 테스트는 `serde_json`을 **개발 의존성으로만** 써서 읽는다(라이브러리와 WASM에는 들어가지 않는다. 로컬 cargo 캐시에 1.0.157이 있다, measured). 테스트에서도 실수 연산을 하지 않으므로 clippy를 `--all-targets`로 돌릴 수 있다.

| 파일 | 내용(전부 TS 엔진이 낸 값) | Rust 쪽 판정 |
| --- | --- | --- |
| `rng.json` | 시드 0, 1, 99, 12345, 987654321, 4294967295마다 처음 64개 값(`rand × 2^32`), `(rand × n) \| 0` 표본, 끝 상태 | 정확 일치 |
| `num.json` | `r` 2,000개(raw; [2^-6, 2^6] 로그 균등 + 경계값 0.115, 0.214, 1, 5.98, 9.38)의 `round(Math.pow(r, ±0.9) × 2^32)`, 날씨 표 8칸 `round(f × 2^32)` | `pow`: \|차\| ≤ 2 + (기대값 >> 38) raw. 표: 정확 일치 |
| `data.json` | 진영·편제 항목·전장·날씨 계수의 규칙 값(십진수는 테스트가 문자열에서 정확히 raw로), 준비한 전장의 `townA`·`cx`·`cz`·`nb`·`objIdx` | 정확 일치 |
| `hex.json` | 전장마다 3000쌍 `[a, b, dist, los]`. 쌍은 `rules.test.ts:27-30`과 같은 방식(시드 99) | `dist` 정확 일치. `los`는 다른 건수 세기(아래) |
| `weather.json` | 전장 3 × 시드 100개(0, 1, 12345, 987654321 포함), 13구간의 `k`·`temp`·`h`와 끝 난수 상태 | 정확 일치를 요구하고 다른 건수를 센다(기대 0) |
| `deploy.json` | `aiPick`: 4진영 × 크레딧 0~260 전부 · `buildRoster`: 4진영 × 편성 3가지(`aiPick(100)`, `aiPick(130)`, 전부 상한)의 `[항목, 이름, 소속]` · `autoDeploy`: 전장 3 × 진영 4 × 공격·방어 × 크레딧 40·100·130·250(96건) · `canPlace`: 전장 3 × 공격·방어 × 기동 수단 4의 배치 가능 칸(점유 없음) | 정확 일치 |

`data.json`의 십진수 변환(테스트 쪽)과 `gen-core-data.mjs`의 변환(생성 쪽)은 **따로 쓴다**. 다섯 줄짜리 함수 둘이 서로를 검사한다.

**부동소수에 기대던 함수의 차이를 세고 보고하는 법**

- **시야선**: Rust 테스트가 3000쌍마다 TS 값과 견줘 다른 쌍을 모으고 두 가지를 단언한다. ① 다른 건수가 테스트에 적어 둔 값과 같다(계획 단계에서 잰 기대값: 다부동 6, 백마고지 2, 횡성 3, measured). ② 다른 쌍은 **모두** 선 위에 `dx = dz` 동률 걸음이 있다(코어의 시야선 계산이 동률 여부를 함께 돌려주는 테스트용 함수를 둔다). ②가 깨지면 원인을 모르는 차이이므로 버그다. 테스트는 `LOS dabu: 6/3000 differ (all on dx=dz tie)` 꼴로 찍는다.
- **날씨**: 정확 일치를 단언한다. 계획 단계에서 3전장 × 시드 10만 개가 전부 일치했다(measured). 한 건이라도 다르면 그 구간의 `temp` raw와 난수 값을 찍고 실패한다.
- **`pow`**: 허용 오차 안인지 단언하고 최대 오차(raw 단위)를 찍는다.
- **이슈에 남길 표**(구현자가 보고서에 채우고 host가 #46에 올린다):

| 함수 | 대조 건수 | 다른 건수 | 이유 |
| --- | --- | --- | --- |
| 시야선(다부동 / 백마고지 / 횡성) | 3000 × 3 | 6 / 2 / 3 (기대) | 선이 칸 변의 한가운데를 지날 때 TS는 부동소수 오차로 갈린다 |
| 날씨 | 300판 × 13구간 | 0 (기대) | — |
| `pow(r, ±0.9)` | 2,000 × 2 | 허용 오차 밖 0 | 최대 오차 raw 단위로 적는다 |

참고로 전체 칸 쌍(전장마다 870,540쌍)에서는 759 / 640 / 685건이 다르다(measured). 이 숫자도 이슈에 함께 적기를 권한다.

---

## 4. engines 검사 변경

**지금**: `scripts/engines.sh`는 `cargo test` → 네이티브 `smoke_hash` → WASM 빌드 → `smokeHash()` → 문자열 비교다(`scripts/engines.sh:6-18`). **clippy는 어디에도 없다**: CI는 `--profile minimal`로 설치하고(`.github/workflows/ci.yml:44`, minimal에는 clippy가 없다 — inferred), 로컬 도구 모음에도 없다(`cargo clippy` → "not installed", measured).

**바꿀 것**

1. `crates/core/Cargo.toml`에 추가:
   ```toml
   [lints.clippy]
   float_arithmetic = "deny"

   [dev-dependencies]
   serde_json = "1"
   ```
   작업 공간 `Cargo.toml`에 `[profile.release] overflow-checks = true`.
2. `.github/workflows/ci.yml:44`에 `--component clippy` 추가. 로컬은 `rustup component add clippy`(네트워크가 필요하다. 구현 지시서에 허가를 적어야 한다).
3. `scripts/engines.sh`:
   ```bash
   # 1) 금지 검사
   cargo clippy -q -p rules-core --all-targets
   cargo clippy -q -p rules-core --target wasm32-unknown-unknown
   if grep -rnE '\b(f32|f64)\b|HashMap|HashSet|BinaryHeap|sort_unstable|std::time' crates/core/src; then
     echo "engines: forbidden construct in crates/core" >&2; exit 1
   fi
   # 2) 생성물이 JSON과 같은가
   node scripts/gen-core-data.mjs --check
   # 3) 네이티브 테스트(TS 대조 자료 포함)
   cargo test -q -p rules-core
   # 4) 모듈별 결과 해시: 네이티브 대 WASM
   native=$(cargo run -q --release -p rules-core --example core_hashes)
   cargo build -q -p rules-core --release --target wasm32-unknown-unknown
   wasm-bindgen --target nodejs --out-dir target/wasm-pkg target/wasm32-unknown-unknown/release/rules_core.wasm
   wasm=$(node -e 'process.stdout.write(require("./target/wasm-pkg/rules_core.js").coreHashes())')
   echo "$native"
   diff <(echo "$native") <(echo "$wasm") || { echo "engines: native and WASM hashes differ" >&2; exit 1; }
   ```
   - clippy를 `-D warnings` 없이 돌린다. `deny`로 올린 린트만 실패시킨다(CI가 `stable`을 따라가므로 새 경고에 깨지지 않게, inferred).
   - WASM 타깃으로도 clippy를 돌리는 이유: `cfg(target_arch = "wasm32")` 코드는 네이티브 린트에서 빠진다.
   - `grep`을 함께 두는 이유: `float_arithmetic`은 연산자만 잡는다. `f64` 타입·리터럴·`as f64`·`.powf()`는 잡지 못한다(inferred). `clippy.toml`의 `disallowed-types`로 `f32`·`f64`를 막을 수 있는지는 확인하지 못했다(**guess**). `grep`은 확실하다.
4. **해시의 내용**(`probe::core_hashes()`): 모듈마다 결과를 정규 바이트로 쓰고 SHA-256. 한 줄에 `이름 해시`.

   | 줄 | 해시하는 것 |
   | --- | --- |
   | `fx` | 난수로 뽑은 1만 쌍의 곱셈·나눗셈·`round`·`floor`, `pow09`·`pow_neg09` 1만 점(raw 범위 [2^-6, 2^6]과 경계) |
   | `rng` | 시드 여섯 개의 처음 1만 값, `below`, `unit` |
   | `data` | `DEMO` 전체의 정규 바이트 |
   | `hex.dabu`, `hex.baek`, `hex.hoeng` | 준비한 전장 배열, 3000쌍의 거리와 시야선 |
   | `weather` | 전장 3 × 시드 100 × 13구간 |
   | `deploy` | 편성(4진영 × 크레딧 0~260), 편제 이름, 자동 배치 96건, 배치 가능 칸 |

   입력 범위를 3장의 대조 자료와 같게 둔다. 그러면 "TS = 네이티브"(cargo test)와 "네이티브 = WASM"(engines)이 같은 입력에서 이어진다.
5. **기준 해시 파일**: `crates/core/tests/golden_hashes.txt`에 `core_hashes()` 출력을 두고 테스트 하나가 견준다. 허용 오차로만 보는 `pow`와 반올림 규칙이 뜻하지 않게 바뀌는 것을 잡는다. 뜻한 변경이면 파일을 다시 만들고 PR에 이유를 적는다.
6. `smoke_hash`, `examples/smoke_hash.rs`, SplitMix64는 지운다(`core_hashes`가 같은 구실을 한다. 다른 사용처 없음: `lib.rs`, `examples/smoke_hash.rs`, `engines.sh`뿐, measured).

`.routing/repo_checks.json`의 명령(`npm run engines`)은 그대로다. 새 CI 작업은 만들지 않는다. 부동소수 금지는 **engines 검사 하나에서** 강제한다.

---

## 5. 검증 계획

| # | 수용 기준(#46) | 검사 | 증거 |
| --- | --- | --- | --- |
| 1 | `crates/core`에 부동소수 연산이 없다 | `npm run engines`의 clippy 두 번(`float_arithmetic = "deny"`)과 `grep` | 통과 출력 + **한 번의 반대 증명**: `let _ = 1.0_f64 + 2.0;`을 임시로 넣어 clippy가 실패하는 출력(커밋하지 않는다) |
| 2 | 정수 영역 함수가 TS와 정확히 같다 | `cargo test -p rules-core`: 거리 9000쌍, 편성, 편제, 자동 배치 96건, 배치 가능 칸, 전장 준비, 데이터. `npm run test`의 `core-fixtures.test.ts`: 자료 = 지금 TS 엔진 | 테스트 이름별 통과 수 |
| 3 | 시야선·날씨의 다른 건수와 이유를 이슈에 | 시야선 테스트(건수 + 전부 동률 걸음), 날씨 테스트(정확 일치), `pow` 허용 오차 | 3장의 표. host가 #46에 올린다(외부 게시는 host 권한) |
| 4 | engines가 결과 해시를 네이티브와 WASM에서 대조 | `npm run engines`의 `diff` | 8줄 출력 + **반대 증명**: WASM에서만 값이 달라지는 한 줄을 임시로 넣어 engines가 실패하는 출력(커밋하지 않는다) |
| 5 | 규약 문서가 있고 뒤 이슈가 그것만 보고 따를 수 있다 | `docs/adr/0001-determinism-contract.md` 존재. task-verifier가 ADR의 **적용 표**를 #47의 TS 파일과 줄 단위로 맞춰 본다: `combat.ts`·`move.ts`·`support.ts`·`vision.ts`·`ai.ts`·`battle.ts`에서 실수·난수·순서에 기대는 자리마다 표에 줄이 있는가 | 빠진 자리 목록(없어야 한다) |
| 공통 | 다섯 검사 | `npm run typecheck`, `npm run lint`, `npm run test`, `npm run engines`, `npm run e2e`(`.routing/repo_checks.json`) | 각 명령의 끝 출력 |
| 공통 | 화면을 고치지 않는다 | `git diff --stat main -- src/components app src/api`가 비어 있다 | 출력 |

**testing_mode 권고: `test_first`.** 이유: 기대값이 구현보다 먼저 있다(TS 엔진이 낸 대조 자료와 ADR의 검증 벡터). 대상이 순수 함수라 검사 지점이 가볍다. 실패하는 테스트 → 구현 → 통과의 순서가 단위마다 그대로 성립한다(U4가 U5~U8보다 앞). `preserve_behavior`는 지킬 기존 Rust 동작이 없어 맞지 않고, `checks_only`는 새 동작을 검증하지 못한다.

task-verifier가 따로 볼 것(구현자의 테스트로는 드러나지 않는다): ① 대조 자료의 기대값이 Rust에서 오지 않았는가(`core-fixtures.test.ts`가 `src/engine`만 import하는가), ② 시야선의 "기대 차이 건수"가 그저 실제 값에 맞춰 적힌 것이 아닌가(동률 단언 ②가 살아 있는가), ③ `data_demo.rs`를 손으로 고치지 않았는가(`--check`).

---

## 6. 되돌리기 비싼 결정

바꾸면 상태 해시·저장된 스냅샷·리플레이가 모두 무효가 되거나(규칙 판을 올려야 한다) 코드 전반을 다시 써야 하는 것.

| # | 결정 | 비싼 이유 |
| --- | --- | --- |
| 1 | `Fx` = `i64` Q31.32, half-up 반올림 | 모든 계산 결과와 해시에 박힌다. #47 이후의 모든 기준 해시·고정 리플레이가 여기에 기댄다 |
| 2 | 정규 바이트 형식과 SHA-256 | M3에서 DB의 스냅샷과 리플레이 `endHash`가 된다(PRD 9장 `snapshots`, `src/api/types.ts:259`) |
| 3 | 시각 = 1/4분 틱, 진지 = 분, 이동 진척 = 쓴 틱 | 상태 구조와 동작이 함께 바뀐다(TS보다 도착이 이른 걸음이 생긴다) |
| 4 | Mulberry32 유지, `unit()`의 뜻, 시드 0 규칙 | 난수 열이 바뀌면 모든 전투가 달라진다 |
| 5 | 시야선을 정수 유리수로, 동률은 식대로 | 모든 전투의 시야에 닿는다. TS와 0.08% 다르다 |
| 6 | `mem`은 삽입 순서 맵 | 잔상의 순서 → 내장 AI의 정찰·사격 대상 |
| 7 | `pow`의 알고리즘과 상수 40개 | 교전 손실의 마지막 비트 |
| 8 | 규칙 함수가 데이터를 인자로 받는다(전역 없음) | 나중에 바꾸면 모든 시그니처가 바뀐다. 지금 정하면 적재 방식(생성 소스 ↔ 런타임)은 싸게 바꿀 수 있다 |
| 9 | 힙을 TS 그대로 | 같은 비용 경로의 선택 |
| 10 | 코어에 serde를 넣지 않는다 | #49의 경계 설계가 여기서 갈린다(별도 크레이트 권장) |

싸게 바꿀 수 있는 것: 대조 자료의 파일 구성, probe의 구성, 모듈 파일 이름, 기준 해시 파일, 데이터에 넣는 표시용 문자열의 범위.

---

## 7. 열린 질문 (권장안 포함)

| # | 질문 | 권장 | 근거 |
| --- | --- | --- | --- |
| Q1 | 이동 진척과 진지를 정확한 단위로 바꾸면 TS보다 한 틱(1/4분, 진지는 1분) 이르다. "이식"으로 볼 것인가? | **정확한 산술을 쓴다.** 규칙의 글 그대로다(걸음에 `stepMin`분, 3시간에 한 단계 — `support.ts:66` 주석). 차이는 #47의 대조 표에 원인으로 적는다 | TS의 늦음은 `stepMin`이 1/4분의 정수배일 때만, 그중 53%에서만 일어난다(measured). `>=`로도 `>`로도 흉내 낼 수 없다 |
| Q2 | `mem`의 순서: 삽입 순서(TS와 같다) vs 부대 번호순(구조가 단순하다) | **삽입 순서.** 번호순은 잔상의 순서를 바꾸는 규칙 변경이다 | `vision.ts:32`, `ai.ts:59,67` |
| Q3 | 수용 기준의 "전장 3개 × 시드 여럿의 자동 배치": 자동 배치는 시드를 읽지 않는다 | **"시드" 대신 편성 여럿**(진영 4 × 공격·방어 × 크레딧 4 = 전장마다 32건)으로 채운다. host가 이슈에 이 해석을 적어 둔다 | `deploy.ts:1` 주석 "적·시야·난수를 읽지 않는다", `deploy.ts:39` 시그니처. 144건 중 서로 다른 결과 114개(measured) |
| Q4 | 시드 0 → 12345를 그대로 둘 것인가(이슈가 물었다) | **그대로 둔다** | 바꾸면 시드 0의 날씨 대조가 깨진다(`rules.test.ts:20-24`). Mulberry32는 상태 0에 문제가 없어 실익도 없다 |
| Q5 | 시야선 차이를 0으로 만들 것인가 | **만들지 않는다.** 0으로 하려면 부동소수 연산을 정수로 흉내 내야 한다. 이슈도 "다른 건수와 이유"를 요구한다 | 다른 쌍 전부가 한 가지 원인(measured) |
| Q6 | 코어 데이터에 표시용 문자열(이름, 설명, 연혁)을 넣을 것인가 | **넣는다.** 지도의 실수·도형 필드만 뺀다 | #49: 카탈로그·전장 자료를 코어에서 받는다. 가짜 서버가 쓰는 필드는 `data.ts:27,36-57,81-97` |
| Q7 | clippy 설치에 네트워크가 필요하다 | host가 구현 지시서에 `rustup component add clippy`와 `serde_json` 내려받기를 허가로 적는다 | 로컬에 clippy 없음(measured). `serde_json` 1.0.157은 로컬 캐시에 있다(measured) |
| Q8 | `i128` 연산이 성능 목표(36시간 1초, PRD 12장)에 닿는가 | #46에서는 재지 않는다(전투가 없다). **#47의 시간 측정에서 확인**하고, 넘으면 `30 / v` 미리 계산으로 줄인다 | 한 판에 `hexMinutes` 36만~178만 번, 경로 탐색 700~1,400번(measured). 연산 비용 추정은 **guess** |
| Q9 | 상태 해시가 16자에서 64자로 길어진다 | **64자 전체.** `endHash`는 문자열이고 길이를 가정한 코드가 없다 | `src/api/types.ts:259,294`. 고정 리플레이는 어차피 #49에서 다시 만든다 |
| Q10 | `smoke_hash`를 지울 것인가 | **지운다**(`core_hashes`가 대체) | 사용처 3곳뿐(measured) |
| Q11 | 화면에 줄 실수(병력 %, 진척률)를 코어가 어떻게 내보내는가 | #49의 몫. 권장: **코어는 정수만 내보내고**(raw 또는 반올림한 값) JS가 나눈다 | ADR R8 |
| Q12 | ADR의 "제안" 상태를 누가 "확정"으로 바꾸는가 | 사용자가 #46의 PR을 검토하며 | 되돌리기 비싼 결정 10개가 들어 있다 |

---

## 8. 뒤 이슈에 규약이 충분한가

| 이슈 | 필요한 것 | 규약의 답 | 남는 것 |
| --- | --- | --- | --- |
| #47 전투 규칙 | 실수 식, 난수, 순서, 해시, 저장·복원 | ADR 결정 1~6과 적용 표(44줄). 계수 상수 표는 `Fx::ratio`로 | 정규 바이트의 **읽기**(#46은 쓰기만), 시야선 메모의 주인, 성능 측정 |
| #47 리플레이 실행 파일 | 초기 조건 + 입력 → 끝 해시 | 해시와 시드 규칙은 정해짐 | 리플레이 JSON을 읽는 법(실행 파일 쪽에서 `serde_json`을 쓰면 코어는 그대로다, inferred) |
| #48 진영 시야 | 장부를 상태·해시에 포함, 좌표순 정렬 | 삽입 순서 맵, 안정 정렬, 정규 바이트. `fog.ts:48-49,60,180-181`의 `Map`과 `sort(byPlace)`가 그대로 대응한다 | `byPlace`가 전순서인지 #48에서 확인(같은 칸의 접촉 둘, **guess**) |
| #49 WASM 경계 | 브라우저용 빌드, 구조체 주고받기, 규칙 판 올리기 | R8(실수 없음), 시드는 `u32`, 해시는 64자 16진 | 경계의 형식과 위치(C5), serde 도입 여부 — #49가 정한다 |
| #53 데이터 교체 | 새 값을 코어에 | JSON을 바꾸고 생성 스크립트를 다시 돌린다. 십진수는 소수 9자리까지 오차 없이 구별된다 | 능력치 필드의 형이 바뀌면 `data` 해시와 규칙 판이 바뀐다 |

---

## 9. 측정 기록

전부 `/tmp/wf46-plan/`에서 돌렸다. TS 엔진은 로더 훅(`hooks.mjs`, `hooks2.mjs`)으로 저장소를 **읽기만** 하며 실행했다. 계측은 메모리에서 소스 문자열을 바꿔 넣었고 저장소 파일은 그대로다.

| 스크립트 | 잰 것 | 결과 |
| --- | --- | --- |
| `run1.mjs` | 내장 AI 대 내장 AI 36시간, 전장 3 × 시드 3(1, 7, 12345) × 크레딧 2(100, 250) = 18판 | `pow` 호출 318,749번(판당 1.2만~2.2만), `r` ∈ [0.00536, 57.86], 유효 구간 안 96.0%, `r = 0` 0번 · `A` ∈ [0.054, 11.7], `D` ∈ [0.084, 20.5] · 경로 비용 최대 1,099.9분 · `stepMin` ∈ [1.2, 116.7] · 병력 손실 최소 0.0025, 조직력 손실 최소 0.0126 · 진영 손실 최대 8,695명 · 판당 난수 5천~8천 번, 경로 탐색 711~1,370번, `hexMinutes` 36만~178만 번 · TS 한 판 0.5~1.3초(Node 24) |
| `run1.mjs` | 이동 진척의 부동소수 효과 | 45,390걸음 중 5,540걸음(12.2%)이 정확한 `ceil(stepMin × 4)`보다 1틱 늦다. 이른 것 0 |
| `prog.mjs` | 그 원인 | `stepMin`이 1/4분의 정수배인 1,297개 값 중 682개(53%)에서 늦다. 정수배가 아닌 20만 개 값에서는 0 |
| `run1.mjs` | 진지 | TS는 1/180씩 181분에 1단계, 2/180씩 91분, 2단계 이상 361분, 3단계 541분 |
| `los.mjs`, `los3.mjs` | 시야선: TS 대 정수 유리수, 전체 칸 쌍 | 다른 쌍 759 / 640 / 685(각 870,540쌍). 3000쌍 표본에서 6 / 2 / 3. `dx = dz` 동률이 없는 쌍에서 다른 것 0. 고도 비교가 정확히 같은 쌍(1,261 / 2,289 / 1,641)은 그것만으로는 차이를 만들지 않는다. 동률이면 x를 고치는 규칙은 2,009 / 3,006 / 2,708쌍이 다르다 |
| `pow.mjs check` | 비트별 log2/exp2의 오차(BigInt 참조 구현 대 `Math.pow`) | [0.1, 10] 100만 점: 최대 절대 오차 1.25×10⁻¹⁰(0.54 raw) · [2^-16, 2^16] 340만 점: 최대 절대 오차 2.4×10⁻⁸, 최대 상대 오차 2.5×10⁻⁶(참값이 2^-14 근처로 아주 작을 때의 마지막 자리) · 조밀한 raw 20만 개에서 단조 |
| `vec.mjs` | ADR의 상수 40개와 검증 벡터 | `C[k]² ≈ C[k−1]`이 2 raw 안(자기 검증 통과) |
| `wx.mjs` | 날씨: Q31.32 정수 계산 대 TS | 전장 3 × 시드 0~99,999, 13구간: 다른 구간 0, 다른 난수 상태 0 |
| `wx.mjs` | 자동 배치의 실수 의존 자리 | 공격 배치 점수의 순서(`vp` 1~6, `cnt` 0~40 전부): 실수와 정수 ×10이 다른 경우 0 · `Math.round((bnd + 0.5)·cols / bands)`와 `round_div` 불일치 0 · `cq` 반올림 불일치 0 · 반 칸 `q` 반올림 불일치 0 |
| `wx.mjs` | 편제 전부를 상한까지 넣은 병력 | rok 11,310 / kpa 9,100 / pva 11,010 / ija 14,060명 |
| 셸 | 도구 | `cargo 1.100.1`, 타깃 `wasm32-unknown-unknown` 있음, **`cargo clippy` 없음** · `/mnt/c/dev/DivisionCommandPost`에 `node_modules` 없음(이 체크아웃에서는 `npm` 검사를 못 돌린다) · cargo 캐시에 `sha2 0.11.3`, `wasm-bindgen 0.2.130`, `serde_json 1.0.157` |

확인하지 못한 것(구현자가 확인):

- `float_arithmetic` 린트가 `[lints.clippy]`로 켜져 실제로 실패시키는지(로컬에 clippy가 없어 돌리지 못했다). 5장의 반대 증명으로 확인한다.
- `auto_deploy` 전체를 정수로 옮긴 결과가 TS와 같은지. 실수에 기대는 자리 넷은 따로 확인했지만(위 표) 함수 전체를 옮겨 돌려 보지는 않았다. 대조 자료 96건이 판정한다.
- Rust로 옮긴 `pow`가 BigInt 참조 구현과 같은 raw를 내는지. ADR의 검증 벡터 11줄이 판정한다.
- WASM에서 `i128` 연산의 실제 비용(#47).
