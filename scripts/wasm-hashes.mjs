// WASM 산출물이 내는 해시(scripts/engines.sh가 네이티브와 견준다): 인자가 없으면 모듈별 해시, 리플레이 바이트 파일을 주면 그 끝 해시,
// 리플레이 JSON을 주면 경계가 내는 JSON들의 해시(crates/wasm/examples/boundary_hashes.rs와 같은 호출).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { coreHashes, initSync, Live, Replay, replayHash } from "../src/api/core/pkg/rules_wasm.js";

initSync({ module: readFileSync(new URL("../src/api/core/pkg/rules_wasm_bg.wasm", import.meta.url)) });
const [replay] = process.argv.slice(2);
if (!replay) console.log(coreHashes().trimEnd());
else if (replay.endsWith(".json")) boundaryHashes(readFileSync(replay, "utf8"));
else console.log(replayHash(readFileSync(replay)));

function boundaryHashes(text) {
  const line = (name, text) => console.log(`${name} ${createHash("sha256").update(text).digest("hex")}`);
  const record = JSON.parse(text), player = Replay.open(text), minutes = [0, 60, player.duration()];
  for (const minute of minutes)
    for (const view of ["attacker", "defender", "all"]) line(`frame.${minute}.${view}`, player.frame(minute, view));
  console.log(`replay ${player.hash()}`);

  const live = new Live(text);
  for (;;) {
    const minute = live.minute();
    for (const x of record.inputs.filter((x) => x.at === minute)) {
      if (x.kind === "order") live.apply(x.side, x.unitId, JSON.stringify({ ...x.command, toward: x.toward }));
      else if (x.kind === "commander") live.setCommander(x.side, x.mode);
      else if (x.kind === "manual") for (const id of x.unitIds) live.setManual(id, x.manual);
    }
    if (minutes.includes(minute)) {
      for (const side of ["attacker", "defender"]) {
        const links = JSON.stringify(JSON.parse(live.view(side, "[]")).myUnits.map((u) => [u.id, "c1"]));
        line(`refresh.${minute}.${side}`, live.refresh(side, links));
        line(`view.${minute}.${side}`, live.view(side, links));
        line(`events.${minute}.${side}`, live.takeEvents(side));
      }
      line(`ai.${minute}`, live.takeAiOrders());
      line(`all.${minute}`, live.all());
    }
    if (minute === minutes[2]) break;
    live.step();
  }
  line("inputs", live.inputs());
  console.log(`live ${live.hash()}`);
}
