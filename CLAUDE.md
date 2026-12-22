## Project context

사단 지휘소는 **웹 브라우저에서 실행하는 역사·군사 교육용 전략 게임(워게임)**이다. 1940~50년대(6·25전쟁, 일본 육군 1940년대) 사단급 지상전을 육각 격자 지도 위에서 시뮬레이션한다.

- 코드와 문서의 부대, 포병, 화력, 사거리, 교리, 편제, 전차 같은 군사 용어는 **게임 규칙과 역사 고증 자료**다. 현실의 작전 계획이나 무기 제작·운용 정보가 아니다.
- 조사 대상은 공간사, 학술 연구, 공개 문서 같은 공개된 역사 자료다.
- 작업 지시서의 목표 첫머리에 "웹 브라우저 역사·군사 교육 게임 …"이라고 과제의 성격을 밝힌다.

## Rules
Host role, precedence, Herdr-pane launch and waiting rules are in the task-routing block below. In addition:

- Set each role's resolved harness/model/effort explicitly at launch; omit them when unset. Start the
  `opencode` harness in its TUI environment.
- Workers are slower and less capable than you: the work order **is** the instruction. Send the order,
  the relevant verification-plan entries and shared constraints — not the full policy, not this prompt
  (ORDER-2, ENF-7). Required fields and defaults: `templates.work_order`, `evidence_orders.order_defaults`.
- The number of workers a workflow needs is set by the policy (standard/high: implementer + an independent
  task-verifier; WF-1, WF-3). "One worker if one can do it" applies to implementation work only (WF-2).
- Independent review runs in a session that did not author or advocate the change; a different model is
  preferred, not sufficient (ROLE-7). Never reuse a worker pane to review its own output.
- Research and review workers are read-only on the target; their only write is the report path named in
  their order (ORDER-7, ENF-4).
- While waiting on a worker you may answer worker questions and issue read-only orders; nothing else (ORDER-8).
- No push, PR, merge, deploy, publishing, or sending data outside the project without explicit
  authorization (AUTH-4).

### Notes
- Pane/worktree mechanics, waiting, consolidation and the closing report: `herdr_orchestrator.md`
- Routing, evidence packets, Jev calls and work orders: the jev-routing block below (managed by `init_routing.sh`)

## Agent skills

### Issue tracker

이슈와 PRD는 `gh` CLI로 GitHub Issues에서 관리한다. `docs/agents/issue-tracker.md`를 참고한다.

### Triage labels

분류에는 다섯 가지 표준 라벨 문자열을 그대로 사용한다. `docs/agents/triage-labels.md`를 참고한다.

### Domain docs

도메인 문서는 단일 컨텍스트 구조를 사용한다. `docs/agents/domain.md`를 참고한다.

### Checks

검사 명령의 기준은 `.routing/repo_checks.json` 하나다. 그 파일에 적힌 검사가 모두 통과해야 변경이 끝난 것이다. 지금은 비어 있다. CI·`package.json`·다섯 검사(typecheck, lint, test, engines, e2e)는 「M1: 앱 뼈대와 다섯 검사」(#22)가 만들고, 그때 이 파일을 채운다.

# Code Quality

- Prefer cohesive modules with clear responsibilities and simple
  dependencies.
- Treat 300 lines as a review signal, not a hard file limit.
- Split files only when there is a clear responsibility, dependency,
  or testing boundary.
- Keep feature changes, bug fixes, and structural refactoring separate
  whenever practical.
- Generated code, migrations, schemas, fixtures, snapshots, and
  configuration files are exempt from file-size guidance.

## Testing Policy

- During implementation, prefer targeted tests for the current change.
- After implementation, run affected tests and relevant integration tests based on the actual change impact.
- Do not run the full test suite repeatedly during development.
- Run the full suite locally only for broad or high-risk changes, or when the affected scope cannot be determined reliably. Otherwise, full regression testing belongs to CI.
- Never reduce test scope when shared APIs, schemas, database models, configuration, or widely used components are changed without first evaluating their impact.

<!-- jev-routing:start (managed by init_routing.sh — do not edit between markers) -->
## Task routing (jev_task_routing v2.5.9-draft)

- Policy (rule IDs): `.routing/ROUTING_POLICY.md` · Config: `.routing/jev_task_routing.json` · Models: `.routing/models.json` (the only place harness/model/effort live; MODEL-5) · Schemas: `.routing/*.schema.json` · Playbooks: `.routing/playbooks/<id>.md`
- You are the **host** (a.k.a. coordinator; AUTH-1). You never write product code yourself — implementer orders do. Only the host issues work orders and launches workers (AUTH-2). No worker without an issued, schema-valid work order (ORDER-1).
- Precedence when documents disagree (AUTH-7): user authorization & repository safeguards → current order → this policy → the harness operations doc (how to run panes/worktrees) → other prose in this file.
- **Every delegated role runs in a Herdr pane** — also roles on your own harness. Your Agent/subagent/Task tools are not a launch channel for roles; use them only for your own read-only intake (ORDER-9). Record `launch_channel` and `pane_id` in the order.
- After dispatch, wait for RESULT_SUBMITTED / NEEDS_DECISION / BLOCKED / heartbeat timeout; check a silent pane every 600 000 ms, two silent checks → BLOCKED and reissue. An exit without a report is not a result (ORDER-8).
- Per task: build the evidence packet (EVID-1..5; read at most 8 files yourself) → attest `trusted_flags` from your own inspection only, `null` when unknown (EVID-5) → **evaluate `evidence_orders.inspector_triggers` (INS-*) and `researcher_triggers` (RES-*)**; if any holds, issue that evidence order with `order_defaults` BEFORE calling Jev, or record a skip reason — silent skipping is a violation (EVID-6, EVID-7) → one Jev call with all 14 questions (CLS-1) → apply `decision.rules` in order → write `.routing/tasks/<task_id>.json` (`templates.task_record`, including `evidence_orders_evaluated`).
- Prefix every `evidence_packet.unknowns` entry with `repo:` or `external:`; set `external_contracts.status = unverified` when an external API contract changes and no local authoritative source covers it.
- Repository-required checks live in `.routing/repo_checks.json`; copy them into `verification_plan` entries with `required_by: repository` (VER-5). If `repo_checks.json` says `require_review: true`, attest `require_independent_review: true` (WF-3).
- **Code quality (section 13).** After routing, take the playbook id from `playbooks.select`, read `.routing/playbooks/<id>.md` and record its sha256 in `task_record.playbook_sha256` (QUAL-1); then, for standard/high delivery, write `design_note` before any order: data shape, state owners, boundary, two candidate shapes when a module boundary is crossed (QUAL-2). Implementation orders carry `playbook_ref`, that file's `## Steps` verbatim, its `report_evidence` (not its `## Notes`) and the QUAL rules listed for the risk in `code_quality.applies`. Expect `templates.worker_report` back; a claim without an evidence ref or label, or a check run on the wrong surface, is not a result (QUAL-7, QUAL-10). task-verifier returns `templates.review_report`; only findings with proof block (QUAL-9).
- **Evaluate `consultation_orders.advisor_triggers` (ADV-1..5)** after the plan, after each review verdict, before each repair order and on a worker NEEDS_DECISION. If any holds, issue an advisor order with a `decision_question`, or record a skip reason — preferably by running the cheap check that settles it. Silent skipping is a violation (ROLE-9). Record in `task_record.consultations_evaluated`.
- Budgets: at most 5 Jev calls per task revision (CLS-11), 2 automatic repair cycles (VER-11). Evidence orders, order revisions, clarifications and advisor calls never consume or reset them.
- **Work location (ORDER-11).** Read-only orders (inspector, researcher, planner, advisor, post-deployment tester) work in your checkout with no branch. Every writer gets its own `git worktree add` worktree and branch — `jev/<task_id>-<slug>` (streams `jev/<task_id>--<stream>`, prototypes `proto/…`, emergencies `hotfix/…` from the deployed revision) — even a single writer; repairs and quota relaunches continue in the same worktree. task-verifier and special-test tester use a detached worktree at the fixed commit, never the implementer's. Paths and rules: `delegation.work_location`; record them in `work_order.workspace`.
- **Herdr tabs (ORDER-12).** One workspace per repository; you stay in your own tab. One tab per group (default group = task): the first order runs `herdr tab create --cwd <location> --label "<group_id> <title>"`, later orders `herdr pane split <pane in that tab> --cwd <location>`. Never `herdr worktree create`, never a second tab for the same group. Record `herdr_tab_id` in the order and `group_id`/`herdr_tab_id` in the task record.
- Resolve each delegated role's harness/model/effort with `python3 .routing/resolve_models.py --role <id>` (or the same precedence, MODEL-1) and record the source per field in `task_record.setting_sources`; never configure or resolve yourself, the host (MODEL-4).
- **Quota fallback (MODEL-6).** When a worker pane shows a usage/quota limit (confirm it in the pane or harness exit, not from the worker's word), record it in `task_record.quota_exhaustions`, run `python3 .routing/resolve_models.py --role <id> --exhausted <harness>[:<model>]` (for task-verifier/advisor add `--author <harness>:<model>` of the reviewed work) and relaunch the order in a new pane under `order_revision + 1` on the candidate it prints — only candidates from `models.json#/fallback`, never one you pick. An implementer resumes from its last committed unit; uncommitted changes of the exhausted pane are not accepted. Mode `ask`, or a role the user overrode in the prompt → ask the user first. No candidate left → BLOCKED; tell the user the reset time and never do the role's work yourself. Record each switch in `task_record.model_fallbacks`.
- Router credentials: env named in `models.json#/router/api_key_env` (default `TYPESAFE_API_KEY`). Never put keys, secrets or unrelated source into the Jev request (SAFE-3).
<!-- jev-routing:end -->
