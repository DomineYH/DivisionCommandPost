-- 탈퇴의 마지막 걸음(ADR 0002 2.3): 로그인 계정과, auth에서 이메일이나 사용자 ID가 남는 줄을 지운다.
-- 부른 쪽의 트랜잭션에서 돌므로 함께 되돌려진다
create function game.delete_account(who uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  -- 이 함수는 부른 사람을 모른다. 탈퇴를 적은 사용자만 지운다: 적지 않고 지우면 남은 토큰이 새 사용자로 통한다
  if not exists (select from game.profiles where user_id = who and withdrawn_at is not null) then
    raise exception 'not withdrawn' using errcode = 'check_violation';
  end if;
  -- 계정이 먼저다. 진행 중인 토큰 갱신을 여기서 기다리므로, 그것이 적은 감사 기록까지 아래에서 보인다
  delete from auth.users where id = who;
  delete from auth.flow_state where user_id = who;
  delete from auth.audit_log_entries where payload ->> 'actor_id' = who::text or payload -> 'traits' ->> 'user_id' = who::text;
end $$;
revoke execute on function game.delete_account(uuid) from public;
grant execute on function game.delete_account(uuid) to game_server;
