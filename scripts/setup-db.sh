#!/usr/bin/env bash
# 서버의 DB 역할 game_server에 새 비밀번호를 넣고, 그 접속 문자열을 클립보드로 건넨다. 여러 번 돌려도 된다.
# 자기 터미널에서: bash scripts/setup-db.sh
# 비밀번호는 화면, 명령의 인자, 파일, 서버의 기록에 나가지 않는다.
set +x -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
die() { echo "setup-db: $1" >&2; exit 1; }

# 표준 입력의 비밀번호 → PostgreSQL이 저장하는 SCRAM 검증값(RFC 5802)
verifier() {
  node -e '
    const { createHash, createHmac, pbkdf2Sync, randomBytes } = require("node:crypto");
    const salt = randomBytes(16);
    const key = pbkdf2Sync(require("node:fs").readFileSync(0), salt, 4096, 32, "sha256");
    const mac = (text) => createHmac("sha256", key).update(text).digest();
    const stored = createHash("sha256").update(mac("Client Key")).digest("base64");
    process.stdout.write(`SCRAM-SHA-256$4096:${salt.toString("base64")}$${stored}:${mac("Server Key").toString("base64")}`);'
}
if [ "${1:-}" = --verifier ]; then
  verifier
  exit
fi

[ -t 0 ] || die "자기 터미널에서 돌린다. 도구 안에서 돌리면 비밀번호를 받을 수 없다."
for tool in psql node openssl clip.exe; do
  command -v "$tool" >/dev/null || die "$tool 이 없다. 아무것도 바꾸지 않았다."
done

echo "1. Supabase 대시보드의 Connect에서 Transaction pooler 문자열(포트 6543)을 복사해 붙여 넣고 Enter를 누른다."
echo "   [YOUR-PASSWORD]는 그대로 둔다. 붙여 넣은 글은 화면에 보이지 않는다."
read -rsp "   문자열: " url
echo
[[ $url =~ ^postgres(ql)?://postgres\.([a-z0-9]+):.*@([a-z0-9.-]+\.pooler\.supabase\.com):6543/postgres(\?.*)?$ ]] ||
  die "Transaction pooler 문자열이 아니다. 아무것도 바꾸지 않았다."
ref=${BASH_REMATCH[2]}
export PGHOST=${BASH_REMATCH[3]} PGPORT=6543 PGDATABASE=postgres PGCONNECT_TIMEOUT=10
export PGSSLMODE=verify-full PGSSLROOTCERT="$root/crates/server/certs/supabase-root-2021.crt"
echo "   프로젝트 $ref, 호스트 $PGHOST"
read -rp "   이 게임의 프로젝트가 맞으면 y: " answer
[ "$answer" = y ] || die "멈췄다. 아무것도 바꾸지 않았다."

read -rsp "2. DB 비밀번호(화면에 보이지 않는다): " admin
echo
as_admin() { PGPASSWORD=$admin psql -XwqAt -v ON_ERROR_STOP=1 -U "postgres.$ref" "$@"; }

found=$(as_admin -c "select count(*) from pg_roles where rolname = 'game_server'") ||
  die "DB에 붙지 못했다. 문자열과 비밀번호를 다시 본다. 아무것도 바꾸지 않았다."
if [ "$found" = 0 ]; then
  as_admin --single-transaction -f "$root/supabase/migrations/20261231140000_game_role.sql"
  echo "3. 스키마 game과 역할 game_server를 만들었다."
else
  echo "3. 역할 game_server가 이미 있다. 비밀번호만 바꾼다."
fi

password=$(openssl rand -hex 32)
stored=$(printf %s "$password" | verifier)
printf "alter role game_server password '%s';" "$stored" | as_admin
echo "4. 새 비밀번호를 넣었다. 앞의 비밀번호는 이제 통하지 않는다."

# 풀러가 새 비밀번호를 늦게 알 수 있다
for wait in 0 5 5 5 5 5 5; do
  sleep "$wait"
  said=$(PGPASSWORD=$password psql -XwqAt -U "game_server.$ref" -c "select current_user" 2>&1) && break
done
[ "$said" = game_server ] || die "game_server로 로그인하지 못했다. 다시 돌려도 된다. 마지막 답: $said"
echo "5. game_server로 로그인되는 것을 확인했다."

trap 'printf "" | clip.exe' EXIT
printf %s "postgresql://game_server.$ref:$password@$PGHOST:6543/postgres" | clip.exe
echo "6. DATABASE_URL의 값을 클립보드에 복사했다. Vercel의 Settings → Environment Variables에 붙여 넣는다"
echo "   (Production과 Preview, Sensitive 켬)."
read -rsp "   저장한 뒤 Enter를 누르면 클립보드를 비운다. "
echo
echo "   비웠다. Windows의 클립보드 기록(Win+V)을 켜 두었으면 거기서도 지운다."
