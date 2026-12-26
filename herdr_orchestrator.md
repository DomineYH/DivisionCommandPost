# Herdr Operating Rules (harness operations document)

This document covers only **how** workers are launched, waited on and wound down. What to assign to whom, when, and how results are verified and accepted is set by `.routing/ROUTING_POLICY.md`; where this document disagrees with it, the policy wins (AUTH-7). Rule IDs below refer to that policy.

## 1. Before starting
- Check the workers, panes and working directories available in the current Herdr server and session.
- Resolve each role's harness/model/effort with `python3 .routing/resolve_models.py --role <id>` and set them explicitly when launching the pane (MODEL-1). For any field that resolves to nothing, omit the argument and let the harness default apply. The `opencode` harness must always be started in its TUI environment.
- Confirm that the pane has the tools the role needs (file read/search; web access for researcher) — see `evidence_orders.tool_preflight`. If a tool is missing, that role is BLOCKED; the host does not answer the gap from memory instead (EVID-7).

## 2. Reusing and splitting workers
- An existing pane may be reused for new work. It is **never** reused to review its own output (ROLE-7).
- Split implementation work only into pieces that can move independently. If one implementer can finish the work, use one. This "minimum" applies to implementation workers only; it never reduces the reviewers and testers the workflow requires (WF-2, WF-3).
- Give each worker that writes concurrently to a Git repository its own worktree. Two writers never share a checkout (SAFE-4).
- Create worktrees on the WSL filesystem, at `~/wt/<repo>/<name>`, not under `/mnt/c`: Windows file locks there leave undeletable directories, and git on `/mnt/c` is slow.

## 3. Handing over instructions
- What goes to a pane is a single work order: the required fields of `templates.work_order` (objective, acceptance criteria, input refs and version, read/write scope, allowed actions, constraints and local discretion, stop conditions, deliverable, report route), the relevant verification-plan entries and shared constraints only (ORDER-2). Never send the full policy, this document or the host prompt (ENF-7).
- Begin the objective with what the task is in software terms (e.g. "Browser game UI/test task: …"). In input refs, give only the spec sections the role needs, with the input version ORDER-2 requires; give a whole milestone spec only when the role checks the whole milestone (e.g. a milestone-wide agent check). Observed: Claude workers refused M5-3..6 with `[general_harms]` before any edit. The game's artillery vocabulary is the suspected trigger; it has not been confirmed.
- Evidence roles (inspector/researcher) use `evidence_orders.order_defaults`: read-only on the target repository, a single write path `.routing/evidence/<order_id>.json` (ORDER-7).
- Never ask a worker to relay anything to another pane. All relaying is done by the host (AUTH-2).
- Orders that produce screenshots carry the constraint "screenshots at most 1280 px wide". The host reads each image once and cites it by path afterwards.
- `.routing/jev_task_routing.json` is 85 KB: print only the key a step needs, e.g. `python3 -c "import json;print(json.dumps(json.load(open('.routing/jev_task_routing.json'))['templates']['work_order'],indent=1))"`.

  | Step | Key |
  |---|---|
  | Evidence order triggers / defaults | `evidence_orders.inspector_triggers`, `.researcher_triggers`, `.order_defaults`, `.tool_preflight` |
  | Jev call / routing | `jev.questions`, `decision.rules`, `workflows` |
  | Playbook / quality rules | `playbooks.select`, `code_quality.applies` |
  | Advisor check | `consultation_orders.advisor_triggers` |
  | Order / record / report shapes | `templates.work_order`, `.task_record`, `.worker_report`, `.review_report` |

- Order tooling lives in `scripts/orders/`; the header of each script gives its usage.

  | Step | Use |
  |---|---|
  | Open the tab of a group | `newtab.sh` (always opens in the host's own workspace) |
  | Jev call | `jev_call.py` |
  | Task record | `record.py new`, then `record.py check` before launching and after every edit |
  | Launch a worker, wait for its report | `launch.sh`, `waitrep.sh` |
  | Rules every order refers to | implementer: `common_impl.md`; task-verifier, also pre-merge reviews: `common_review.md` |

## 4. Waiting and liveness (ORDER-8)
- After delegating, wait for a signal from the pane. There are four: `RESULT_SUBMITTED`, `NEEDS_DECISION`, `BLOCKED`, or a heartbeat timeout.
- If 600,000 ms pass with no signal, check the pane's state (still running, or exited). After two consecutive silent checks, record the order as BLOCKED and reissue it or escalate to the user.
- A worker that exited without a report has **not** submitted a result. Do not accept whatever it left behind; inspect it only for diagnosis, then reissue under a new revision (AUTH-5).
- While waiting, the host may: answer a worker's `NEEDS_DECISION` (Q-2), issue read-only evidence or consultation orders, inspect reports and artifacts already returned, record state. The host may not: edit product code, put a second writer on the same resources, or accept the task.

## 5. Handling reports
- Worker reports are short: outcome, commit or artifact location, verification results, open issues. Full logs never go into the main conversation.
- After reading a report, always inspect the actual diff, screenshots or artifacts yourself. A completion message or a reviewer's PASS is an input to acceptance, not acceptance (AUTH-5, VER-7).
- When independent review is needed, have a worker in a **different session** — one that neither authored nor advocated the change — inspect a pinned commit or artifact version. A different model is better still, but is not by itself independence (ROLE-7).
- Resolve factual disagreements with tests or verifiable evidence. The judgement is the host's (Q-2).

## 6. Consolidation
- Gather accepted changes into one checkout and integrate there. Integration is a new target, so rerun the required current-head checks under the policy's revalidation rule (VER-10 `target_or_contract_change`). Evidence whose validity is established may be reused under VER-9, labelled `reused` / `revalidated_from_prior_revision`.
- Unless the user has explicitly authorized it, do not push, open a PR, merge, deploy, publish, touch production or send sensitive data outside (AUTH-4). Without authorization, report "ready to merge" and stop.

## 7. Cleanup and closing
- Release the panes, worktrees and temporary resources created for this task once they are no longer needed. Preserve existing work and any artifacts not yet delivered.
- Close with four items: what was completed / verification evidence (commands, target revision, result refs) / open or unverified items / panes and worktrees still held.
