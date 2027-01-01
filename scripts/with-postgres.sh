#!/usr/bin/env bash
# Runs a command next to a throwaway Postgres with TLS and every migration applied: with-postgres.sh cargo test ...
# Needs no Docker and no root. The binaries are fetched once into ~/.cache.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
version=17.12.0
sum=7a8951dc117490f2d4161600836c8b1055306aff86e0a472aad55457651e5cbd
pg="$HOME/.cache/dcp-postgres-$version"
dir=$(mktemp -d)
trap '"$pg/bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT

if [ ! -x "$pg/bin/postgres" ]; then
  name=embedded-postgres-binaries-linux-amd64
  curl -sSfL -o "$dir/pg.jar" "https://repo1.maven.org/maven2/io/zonky/test/postgres/$name/$version/$name-$version.jar"
  echo "$sum  $dir/pg.jar" | sha256sum -c --quiet
  python3 -I -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extract("postgres-linux-x86_64.txz", sys.argv[2])' "$dir/pg.jar" "$dir"
  mkdir "$dir/pg"
  tar xJf "$dir/postgres-linux-x86_64.txz" -C "$dir/pg"
  mkdir -p "$HOME/.cache"
  mv -T "$dir/pg" "$pg"
fi

cd "$dir"
for ca in ca other; do
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=$ca" -keyout $ca.key -out $ca.crt 2>/dev/null
done
openssl req -newkey rsa:2048 -nodes -subj "/CN=db.test" -keyout server.key -out server.csr 2>/dev/null
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 2 -extfile <(echo "subjectAltName=DNS:db.test") -out server.crt 2>/dev/null
chmod 600 server.key

port=$(python3 -I -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
"$pg/bin/initdb" -D data -U admin -A trust --no-sync >/dev/null
cat >> data/postgresql.conf <<C
ssl = on
ssl_cert_file = '$dir/server.crt'
ssl_key_file = '$dir/server.key'
listen_addresses = '127.0.0.1'
port = $port
unix_socket_directories = '$dir'
fsync = off
C
printf 'local all all trust\nhostssl all all 127.0.0.1/32 scram-sha-256\n' > data/pg_hba.conf
"$pg/bin/pg_ctl" -D data -l pg.log -w start >/dev/null || { cat pg.log >&2; exit 1; }

sql() { psql -h "$dir" -p "$port" -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
# As on Supabase, migrations run as a `postgres` that is no superuser, next to the roles of the browser.
sql -U admin -c "create role postgres login createrole createdb bypassrls; grant all on database postgres to postgres; create role anon; create role authenticated; grant anon, authenticated to postgres"
# What of Supabase Auth a withdrawal touches. The real one is there in the job `e2e-server` only.
sql -U admin <<'A'
create role supabase_auth_admin;
create schema auth authorization supabase_auth_admin;
set role supabase_auth_admin;
create table auth.users (id uuid primary key, email text);
create table auth.identities (user_id uuid not null references auth.users on delete cascade, email text);
create table auth.flow_state (id uuid primary key, user_id uuid);
create table auth.audit_log_entries (id uuid primary key, payload json);
grant usage on schema auth to postgres;
grant all on all tables in schema auth to postgres;
A
for f in "$root"/supabase/migrations/*.sql; do sql -U postgres --single-transaction -f "$f"; done
password=$(openssl rand -hex 16)
# The verifier that the user's script would store, so every test that logs in checks that one too.
verifier=$(printf %s "$password" | bash "$root/scripts/setup-db.sh" --verifier)
sql -U postgres -c "alter role game_server password '$verifier'"

cd "$root"
TEST_DATABASE_URL="postgresql://game_server:$password@db.test:$port/postgres" \
TEST_ADMIN_URL="host=$dir port=$port user=postgres dbname=postgres" \
TEST_CA="$dir/ca.crt" TEST_OTHER_CA="$dir/other.crt" "$@"
