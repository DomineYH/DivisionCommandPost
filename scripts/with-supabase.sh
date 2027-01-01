#!/usr/bin/env bash
# Runs a command next to a throwaway local Supabase (Auth, Postgres, a mailbox) with every migration applied:
# with-supabase.sh npx playwright test -c playwright.server.config.ts. Needs Docker, so CI runs it.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
dir=$(mktemp -d)
sb() { npx --yes supabase@3.8.0 --workdir "$dir" "$@"; }
trap 'sb stop --no-backup >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT

cp -r "$root/e2e-server/supabase" "$dir/"
cp -r "$root/supabase/migrations" "$dir/supabase/"
sb start -x studio,realtime,storage-api,imgproxy,postgrest,postgres-meta,edge-runtime,logflare,vector,supavisor
key=$(sb status -o env 2>/dev/null | sed -n 's/^PUBLISHABLE_KEY="\(.*\)"$/\1/p')
[ -n "$key" ] || { echo "with-supabase: no publishable key" >&2; exit 1; }
admin=postgresql://postgres:postgres@127.0.0.1:54322/postgres

# The server speaks over TLS only, and checks the name.
cd "$dir"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=ca" -keyout ca.key -out ca.crt 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=db.test" -keyout server.key -out server.csr 2>/dev/null
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 2 -extfile <(echo "subjectAltName=DNS:db.test") -out server.crt 2>/dev/null
db=$(docker ps --format '{{.Names}}' | grep '^supabase_db_dcp-e2e$')
data=$(psql "$admin" -XAtc "show data_directory")
for f in server.crt server.key; do docker cp "$f" "$db:$data/dcp-$f"; done
docker exec -u root "$db" sh -c "chown postgres $data/dcp-server.* && chmod 600 $data/dcp-server.key"
docker exec "$db" psql -U supabase_admin -h 127.0.0.1 -d postgres -v ON_ERROR_STOP=1 -Xq \
  -c "alter system set ssl_cert_file = '$data/dcp-server.crt'" -c "alter system set ssl_key_file = '$data/dcp-server.key'" \
  -c "alter system set ssl = on" -c "select pg_reload_conf()" >/dev/null
ssl() { [ "$(psql "$admin" -XAtc "show ssl")" = on ]; }
for _ in $(seq 20); do ssl && break; sleep 0.5; done
ssl || { echo "with-supabase: no TLS" >&2; exit 1; }

password=$(openssl rand -hex 16)
psql "$admin" -v ON_ERROR_STOP=1 -Xqc "alter role game_server password '$(printf %s "$password" | bash "$root/scripts/setup-db.sh" --verifier)'"

cd "$root"
SUPABASE_AUTH_ISSUER=http://127.0.0.1:54321/auth/v1 \
DATABASE_URL="postgresql://game_server:$password@db.test:54322/postgres?hostaddr=127.0.0.1" DATABASE_CA="$dir/ca.crt" \
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$key" \
TEST_ADMIN_URL="$admin" TEST_MAILBOX=http://127.0.0.1:54324 "$@"
