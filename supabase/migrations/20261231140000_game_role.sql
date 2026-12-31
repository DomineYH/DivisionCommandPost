create schema game;

-- 비밀번호 없이 만든다. 넣을 때까지 로그인할 수 없다
create role game_server login noinherit bypassrls;
alter role game_server set idle_in_transaction_session_timeout = '10s';

grant usage on schema game to game_server;
-- 이 스키마에 뒤에 만드는 표도 같은 권한을 받는다
alter default privileges in schema game grant select, insert, update, delete on tables to game_server;
