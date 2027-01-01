# 사단 지휘소

웹 브라우저에서 하는 역사·군사 교육용 전략 게임이다. 무엇을 만드는지는 [PRD](PRD/), 용어는 [GLOSSARY.md](GLOSSARY.md), 서버의 규약은 [ADR 0002](docs/adr/0002-server-contract.md)에 있다.

## 필요한 것

- Node.js 24
- Rust stable과 `wasm32-unknown-unknown` 타깃: [rustup](https://rustup.rs)을 설치하고 `rustup target add wasm32-unknown-unknown`
- wasm-bindgen CLI. 판이 `crates/wasm/Cargo.toml`의 `wasm-bindgen`과 같아야 한다: `cargo install wasm-bindgen-cli --version <판> --locked`
- C 컴파일러(`cc`): 함수와 서버의 암호 라이브러리를 빌드한다

**Rust 없이는 앱을 돌릴 수 없다.** 규칙은 Rust로만 쓰여 있고 그 WASM은 저장소에 두지 않는다. `npm run dev`, `build`, `typecheck`, `test`, `e2e`가 모두 먼저 WASM을 만든다. Rust를 설치할 수 없는 기계에서는 배포된 주소를 연다.

```sh
npm ci
NEXT_PUBLIC_GAME_API=fake npm run dev
```

`fake`는 브라우저 안의 개발용 가짜 서버다. 새로 고치면 처음으로 돌아간다. 값을 적지 않으면 실제 서버(`/api`와 Supabase)를 부른다. 가짜 서버는 배포할 수 없다: Vercel의 빌드가 실패한다.

## 검사

`npm run typecheck`, `lint`, `test`, `engines`, `e2e`가 모두 통과해야 한다. `engines`는 일회용 PostgreSQL을 `~/.cache`에 받아 띄운다(`scripts/with-postgres.sh`). Docker와 관리자 권한은 필요 없고, x86-64 리눅스와 `psql`, `openssl`, `curl`, `xz`, `python3`이 있어야 한다. 서버의 시험만 돌리려면:

```sh
bash scripts/with-postgres.sh cargo test -p game-server
```

`e2e`는 가짜 서버로 돈다. 실제 서버와 진짜 Supabase Auth로 도는 시험은 Docker가 필요해 CI의 `e2e-server`가 맡는다. Docker가 있는 기계에서는 이렇게 돌린다:

```sh
bash scripts/with-supabase.sh npx playwright test -c playwright.server.config.ts
```

## 배포

Vercel이 push마다 `scripts/vercel-build.sh`로 화면과 함수(`api/index.rs`)를 함께 빌드한다. `/api/*`는 모두 이 함수로 간다(`vercel.json`).

| 환경 변수 | 값 |
| --- | --- |
| `SUPABASE_AUTH_ISSUER` | 로그인 토큰의 발급자, `https://<프로젝트>.supabase.co/auth/v1`. `https`가 아니면 함수가 뜨지 않는다 |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<프로젝트>.supabase.co`. 브라우저가 로그인할 때 부른다. 빌드할 때 굳는다 |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase의 공개 키(`sb_publishable_…`). 비밀값이 아니다. 빌드할 때 굳는다 |
| `NEXT_PUBLIC_GAME_API` | **두지 않는다.** `fake`면 빌드가 실패한다 |
| `DATABASE_URL` | 역할 `game_server`의 접속 문자열. **비밀값**이다. 아래의 스크립트가 만든다 |

`DATABASE_URL`은 자기 터미널에서 `bash scripts/setup-db.sh`로 만든다(WSL). 처음이면 스키마 `game`과 역할 `game_server`도 만들고, 다시 돌리면 비밀번호를 바꾼다. 바꾼 뒤에는 Vercel의 값도 바꾸고 다시 배포한다.

배포한 뒤에는 `node scripts/check-deploy.mjs <주소>`로 확인한다. 전투의 처리 시간은 `node scripts/measure-sync.mjs <주소>`로, 풀러가 죽은 함수의 트랜잭션을 되돌리는지는 `bash scripts/check-pooler.sh`로 잰다. 둘 다 비밀값을 물으므로 자기 터미널에서 돌린다.

### 이메일 로그인

메일 발송 서비스를 정하기 전에는 열리지 않는다. 열 때 Supabase의 Authentication에서 SMTP를 넣고, Site URL을 끝에 `/`가 없는 배포 주소로 두고, Email Templates의 **Confirm sign up**과 **Magic link** 둘에 `e2e-server/supabase/templates/link.html`의 내용을 넣는다. 제목은 「사단 지휘소」 로그인 링크다. 발송 서비스의 링크 추적은 끈다: 켜 두면 링크가 바뀐다.

### DB의 구조

`supabase/migrations/`의 파일을 이름 순서로 적용한다. `setup-db.sh`나 `psql`로 적용한 것은 Supabase의 이력 표에 남지 않는다. 뒤에 `supabase db push`를 쓰려면 먼저 `supabase migration repair --status applied <시각>`으로 이력을 맞춘다.

처음의 스키마와 역할을 되돌리는 SQL은 이 순서여야 한다. **`game`의 자료가 모두 지워진다.**

```sql
drop schema game cascade;
drop role game_server;
```
