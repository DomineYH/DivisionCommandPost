#!/usr/bin/env bash
# 죽은 함수의 트랜잭션이 배포한 프로젝트의 풀러를 거쳐 되돌려지는지 본다 (ADR 0002 결정 4.3). 표는 만지지 않는다.
# 자기 터미널에서: bash scripts/check-pooler.sh
# game_server로 붙어 advisory 잠금을 잡은 psql을 kill -9 하고, 둘째 연결이 그 잠금을 얻기까지의 시간을 잰다.
#   idle: 놀던 트랜잭션. 10초 남짓 안에 풀려야 한다(idle_in_transaction_session_timeout)
#   busy: 8초짜리 문장 도중. 그 문장의 나머지만큼 걸릴 수 있다. 참고로만 본다
# 접속 문자열은 화면, 명령의 인자, 파일에 나가지 않는다.
set +x -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
die() { echo "check-pooler: $1" >&2; exit 1; }
[ -t 0 ] || die "자기 터미널에서 돌린다. 도구 안에서 돌리면 접속 문자열을 받을 수 없다."
command -v psql >/dev/null || die "psql이 없다."

echo "DATABASE_URL의 값(scripts/setup-db.sh가 클립보드에 넣은 것)을 붙여 넣고 Enter를 누른다. 화면에 보이지 않는다."
read -rsp "문자열: " url
echo
[[ $url =~ ^postgres(ql)?://(game_server\.[a-z0-9]+):([^@]+)@([a-z0-9.-]+\.pooler\.supabase\.com):6543/postgres$ ]] ||
  die "game_server의 Transaction pooler 문자열이 아니다."
export PGUSER=${BASH_REMATCH[2]} PGPASSWORD=${BASH_REMATCH[3]} PGHOST=${BASH_REMATCH[4]} PGPORT=6543 PGDATABASE=postgres
export PGCONNECT_TIMEOUT=10 PGSSLMODE=verify-full PGSSLROOTCERT="$root/crates/server/certs/supabase-root-2021.crt"
unset url
echo "호스트 $PGHOST"

# 이번 실행만의 잠금 번호
key=$((RANDOM * 32768 + RANDOM))
for how in idle busy; do
  coproc P { exec psql -XAtqw; }
  pid=$P_PID
  exec 7>&"${P[1]}" 8<&"${P[0]}"
  echo "begin; select pg_advisory_xact_lock($key); select 'held';" >&7
  held=
  while read -r -t 15 x <&8; do [ "$x" = held ] && { held=1; break; }; done
  [ -n "$held" ] || die "DB에 붙지 못했다."
  [ $how = idle ] || { echo "select pg_sleep(8);" >&7; sleep 0.5; }
  kill -9 "$pid"
  exec 7>&- 8<&-
  wait "$pid" 2>/dev/null || true
  at=$(date +%s%N)
  psql -XAtqw -v ON_ERROR_STOP=1 >/dev/null <<<"begin; set local lock_timeout = '40s'; set local statement_timeout = '40s'; select pg_advisory_xact_lock($key); rollback;" ||
    die "$how: 40초가 지나도 잠금이 풀리지 않았다. 멈추고 알린다."
  ms=$((($(date +%s%N) - at) / 1000000))
  echo "$how: ${ms} ms 뒤에 풀렸다"
  [ $how = busy ] || [ $ms -le 12000 ] || die "idle이 12초를 넘었다. 멈추고 알린다."
done
echo "check-pooler: 통과"
