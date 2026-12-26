## 공통 규칙 (구현 지시서 모두에 적용)

플레이북의 Steps, 보고서에 꼭 넣을 것(report_evidence), testing_mode는 지시서가 싣는다.

### 코드 품질 (QUAL-2..8)
- 설계 노트(design_note)대로 만든다. 맞지 않으면 멈추고 NEEDS_DECISION.
- 수용 기준을 만족하는 가장 작은 diff. 쓸모없어진 코드는 지운다. 추측성 추상화, 일어날 수 없는 상태의 방어 코드, 요청 없는 호환 계층, 관계없는 수정 금지. 범위 밖 개선은 보고만 한다.
- 작은 단위로 일한다: 정상 상태 → 변경 하나 → 검사 실행 → 커밋. 보고서에 단위마다 실행한 검사와 결과를 적는다.
- 테스트는 인터페이스로 관찰되는 동작을 단언한다. 기대값은 요구사항에서 온다(구현을 베끼지 않는다). 내부만 바뀌면 통과하고 동작이 깨지면 실패해야 한다.
- 완료는 실제 표면에서 확인한다(UI는 실행 중인 앱에서 흐름을 직접 돈다, CLI는 실제 명령을 돌린다). 타입 검사 통과나 자기 보고는 통과가 아니다. 돌리지 못한 검사는 `inconclusive`로 적는다.
- 제출 전에 diff 전체를 다시 읽고 다음을 확인한 사실을 보고서에 적는다: 설명조·잔여 주석 없음 / 디버그 출력·주석 처리한 코드·담당자 없는 TODO 없음 / 추측성 추상화·불필요한 방어 코드 없음 / 관계없는 수정·포맷 변경 없음 / 이름과 구조가 주변 코드를 따름.

### 이 작업
- **소유 파일 밖은 고치지 않는다.** 고쳐야 하면 멈추고 NEEDS_DECISION.
- 화면은 `GameApi`만 부른다. 용어는 `GLOSSARY.md`를 따른다. 군사 용어는 게임 규칙과 공개 역사 고증 자료의 용어다.
- 도구: `export PATH=$HOME/.cargo/bin:$HOME/.cache/wf22-toolchain/wasm-bindgen-0.2.130-x86_64-unknown-linux-musl:$PATH CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER=$HOME/.cache/wf22-toolchain/zigcc`. `node_modules`는 host가 설치해 두었다(`npm ci`는 돌리지 않는다). `CARGO_TARGET_DIR`는 정하지 않는다(이 worktree의 `target`을 쓴다).
- 메모리가 7GB뿐이다. `npm ci`, WASM 빌드, `npm run build`, typecheck, 전체 시험, e2e는 `flock /tmp/dcp-heavy.lock <명령>`으로 감싼다. 자기 시험 파일 하나를 vitest로 돌리는 것은 감싸지 않아도 된다(WASM 빌드가 이미 되어 있을 때).
- 단위마다 바뀐 모듈의 시험만 돌린다. 끝 검사는 지시서가 정한 것을 한 번씩 돌린다. 나머지는 PR의 CI가 맡는다(돌리지 않았다고 보고서에 적는다).
- 시험을 지울 때는 단언마다 이어받은 시험을 보고서에 적는다(`CODING_STANDARDS.md`의 「지운 시험의 단언은 하나씩 이어받는다」).
- 당신은 **작업자**다. 저장소 CLAUDE.md의 "host"·task-routing 규칙은 당신에게 해당하지 않는다(직접 코드를 쓴다). 하위 에이전트·다른 작업자를 부르지 않는다.

### 작업 방식
- test_first면 실패하는 시험을 먼저 쓰고 고치기 전 코드에서 실패한 출력을 보고서에 남긴다. preserve_behavior면 고치기 전에 지금의 시험을 돌려 결과를 적고 단위마다 같은 시험이 초록인지 본다.
- 자기 worktree와 브랜치 안에서만 쓴다. push, PR, 이슈 댓글, 다른 브랜치 수정 금지. sudo나 시스템 패키지 설치가 필요하면 BLOCKED.
- 질문은 멈추고 `NEEDS_DECISION: <질문> | 근거 | 추측하면 생길 일 | 권장안` 한 줄로. 해결 불가는 `BLOCKED: <이유>`.
- 보고서: `templates.worker_report` 형식 JSON(task_id, order_id, order_revision, status, head_revision, goal, playbook_id, changes, units[{change,check,result_ref}], reproduction{command,before_ref,after_ref}, verification[{check,surface,verdict: pass|fail|inconclusive,result_ref}], self_review{hygiene_checked,notes}, claims[{claim, evidence_ref 또는 label: measured|inferred|guess}], out_of_scope_findings, open_decisions)을 지시서가 정한 절대 경로(커밋하지 않음)에 쓴다. 보고서는 모든 일이 끝난 뒤 마지막에 한 번만 쓴다.
- 마지막 줄은 정확히 `RESULT_SUBMITTED <보고서 경로> <head 커밋 해시>`.
