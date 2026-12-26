#!/usr/bin/env python3
"""Task records in .routing/tasks of the main checkout.

record.py new <task_id>    write the empty template with the repository checks filled in; never overwrites
record.py check <task_id>  print every schema error and every finding of verify_routing.py on this record; exit 1 if any
"""
import json, pathlib, subprocess, sys

here = pathlib.Path(__file__).resolve().parent
git = subprocess.run(["git", "-C", str(here), "rev-parse", "--path-format=absolute", "--git-common-dir"], capture_output=True, text=True, check=True)
root = pathlib.Path(git.stdout.strip()).parent
routing = root / ".routing"


def new(path, task_id):
    record = json.loads((routing / "jev_task_routing.json").read_text(encoding="utf-8"))["templates"]["task_record"]
    commands = json.loads((routing / "repo_checks.json").read_text(encoding="utf-8"))["commands"]
    record["task_id"] = record["group_id"] = task_id
    checks = [
        {"check_id": f"R{i}", "gate": "pr_candidate", "objective": c, "coverage_scope": "repository", "required_by": "repository",
         "executor_ref": "PR CI", "command_or_family_ref": c, "environment_ref": "GitHub Actions", "coverage_input_refs": [], "evidence_refs": []}
        for i, c in enumerate(commands.values(), 1)
    ]
    record["verification_plan"].update(checks=checks, required_check_refs=[c["check_id"] for c in checks])
    with path.open("x", encoding="utf-8") as f:
        json.dump(record, f, ensure_ascii=False, indent=2)
    print(path)


def check(path):
    from jsonschema import Draft202012Validator

    defs = json.loads((routing / "jev_task_routing.schema.json").read_text(encoding="utf-8"))["$defs"]
    record = json.loads(path.read_text(encoding="utf-8"))
    errors = Draft202012Validator({"$ref": "#/$defs/taskRecord", "$defs": defs}).iter_errors(record)
    found = [f"{'/'.join(map(str, e.path))}: {e.message[:300]}" for e in errors]
    out = subprocess.run([sys.executable, str(routing / "verify_routing.py"), "--project", str(root), "--quiet"], capture_output=True, text=True)
    found += [line.strip() for line in out.stdout.splitlines() if path.name in line]
    print("\n".join(found) or f"{path.name}: ok")
    return bool(found)


if len(sys.argv) != 3 or sys.argv[1] not in ("new", "check"):
    sys.exit(__doc__)
target = routing / "tasks" / f"{sys.argv[2]}.json"
sys.exit(new(target, sys.argv[2]) if sys.argv[1] == "new" else check(target))
