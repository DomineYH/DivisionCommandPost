# 스파이크: 결정론 Rust 크레이트의 WASM 빌드 검증 (이슈 #7)

웹 브라우저 역사·군사 교육 게임 프로젝트의 기술 검증용 버리는 코드다. 제품 코드가 아니며 main에 병합하지 않는다.

## 이 프로토타입으로 내릴 결정

PRD 7장의 "Rust 시뮬레이션 코어 하나를 서버(네이티브)와 브라우저(WASM)가 함께 쓴다"는 안을 유지할지 정한다.
정수·고정소수점 연산과 시드 난수만 쓰면 두 빌드의 결과가 비트 단위로 같은가?

## 결과 (2026-12-10, rustc 1.100.1, Node v24.21.0)

| 빌드 | 시드 0..99 레코드(8000 바이트)의 SHA-256 |
| --- | --- |
| 네이티브 x86_64-unknown-linux-musl, release | `2ba83d4710afa7e7ed4f780ce6913c672cf8a982b49fbc6da0f95a9384e295c3` |
| 네이티브 x86_64-unknown-linux-musl, small | `2ba83d47…e295c3` (같음) |
| wasm32-unknown-unknown dev, release, small (Node) | `2ba83d47…e295c3` (세 빌드 모두 같음) |
| wasm32 release (Chrome 156, Playwright, `instantiateStreaming`) | `2ba83d47…e295c3` (같음) |

**결론: 일치한다.** 이 계산은 정수와 고정소수점만 쓰므로 네이티브 빌드, WASM 빌드, 최적화 수준과 관계없이 같은 바이트를 낸다.

`.wasm` 크기(바이트, `gzip -9`는 괄호 안):

| 프로필 | 원본 | gzip |
| --- | --- | --- |
| dev (최적화 없음, 디버그 정보) | 2,143,164 | 464,330 |
| release (opt-level 3, panic=abort) | 37,531 | 15,069 |
| small (opt-level z, LTO, codegen-units 1, strip) | 36,462 | 15,897 |

이 크기에는 부동소수점 측정 함수(`float_probe`, libm의 exp/sin/pow)가 포함된다.
`wasm-opt`(binaryen)는 이 장비에 없어 돌리지 않았다.

### 부동소수점 메모 (선택 실험)

10만 개 입력에 대해 결과 비트를 해시해 비교했다(`probe[w]`).
sqrt는 세 환경이 같았다(IEEE가 올바른 반올림을 요구한다).
exp와 pow는 네이티브(musl libm)와 WASM(Rust 내장 libm)이 서로 달랐다.
sin은 두 Rust 빌드가 같았지만 JS `Math.sin`과는 달랐다.
**한 줄 메모: 사칙연산과 sqrt는 어디서나 같지만, exp·sin·pow 같은 초월함수는 플랫폼마다 구현(libm, JS 엔진)이 달라 마지막 비트가 어긋난다. 규칙 계산에는 이런 함수를 쓰지 않는다.**

| 함수 | 네이티브 musl | WASM | JS Math |
| --- | --- | --- | --- |
| exp | ab38d042… | 3b764aa8… | 3b764aa8… |
| sin | e1e49eed… | e1e49eed… | e9afe419… |
| pow(x,1.7) | c6699b48… | 29228cd0… | 91c9dd59… |
| sqrt | 3bcbc096… | 3bcbc096… | 3bcbc096… |

## 흉내 낸 계산 (`src/lib.rs`, 수치는 자리표시값)

- 지도: 44×30 육각 격자, 시드로 만든 고도와 지형(도로, 야지, 숲, 늪).
- 이동 시간: 20칸 도보 행군. 지형별 기본 속도(도로 4 km/h, 야지 2.4 km/h 등)에 오르막·내리막 경사 보정과 날씨 보정을 곱한다. 값은 Q16.16 고정소수점이다.
- 시선 판정: 육각 직선(정수 cube round), 눈높이 10 m, 숲 장애 15 m. 8쌍을 판정한다.
- 교전 한 번: 병력×화력 대 병력×방호×진지화×지형, 전력비의 정수 제곱근, 2d6 주사위, 손실, 사기, 후퇴.
- 난수: SplitMix64(래핑 정수 연산만 쓴다).
- 레코드: 시드마다 i64 10개(리틀 엔디언).

## 재현

```sh
rustup target add wasm32-unknown-unknown x86_64-unknown-linux-musl
cargo run -q --release -- records 100 | sha256sum           # 네이티브
cargo build --lib --release --target wasm32-unknown-unknown
node run_wasm.mjs target/wasm32-unknown-unknown/release/detcore_spike.wasm 100 100000
cargo run -q --release -- probe 100000                       # 네이티브 부동소수점 측정
python3 -m http.server 8787   # 그다음 브라우저에서 http://127.0.0.1:8787/index.html
```

`.cargo/config.toml`은 이 장비에 C 툴체인(`cc`)이 없어 네이티브 빌드를 rust-lld로 링크하는 정적 musl 바이너리로 만든다.

## 브라우저 로드 방법

- **확인함: wasm-bindgen 없이 원시 ABI.** `WebAssembly.instantiateStreaming(fetch(...), {})`로 불러오고 `run(n)`이 돌려준 포인터에서 `n × 80` 바이트를 읽는다(`index.html`).
  가져오는 것(import)이 없어 JS 접착 코드가 필요 없다.
- **확인 못 함: wasm-bindgen.** wasm-bindgen 0.2.130 의존성은 빌드 스크립트와 프로시저 매크로를 호스트에서 링크해야 한다.
  이 장비에는 `cc`가 없어 `linker 'cc' not found`로 실패했다.
  C 툴체인이 있는 장비에서 쓸 경로는 `#[wasm_bindgen]` 내보내기, `wasm-bindgen --target web`, 생성된 ES 모듈의 `init()` 호출 순서다.
  같은 이유로 `cargo install wasm-bindgen-cli`도 돌리지 않았다.

## 확인하지 않은 것

- glibc 네이티브(Vercel 서버의 실제 타깃). 정수 코어는 libc를 쓰지 않으므로 결과가 같을 것으로 보지만 측정하지 않았다. glibc에서는 부동소수점 측정값이 musl과 또 다를 수 있다.
- Firefox와 Safari. Chrome 156만 확인했다.
- wasm-opt 적용 후 크기.
