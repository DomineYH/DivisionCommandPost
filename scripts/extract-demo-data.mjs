// 일회용: Demo/사단지휘소.html의 편제·전장 자료를 src/engine/data/로 뽑는다(#24).
// 픽셀 고도(hm)와 수면 마스크(wm)는 화면용이라 뺀다. 결과는 src/engine/data.test.ts가 오라클과 대조한다.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

const html = readFileSync(new URL("../Demo/사단지휘소.html", import.meta.url), "utf8");
const block = (start) => html.slice(html.indexOf(start), html.indexOf("</script>", html.indexOf(start)));
const ctx = createContext({});
runInContext("globalThis.window = globalThis;", ctx);
runInContext(block("window.WG_MAPS=["), ctx);
runInContext(block("/* 사단 지휘소 — 게임 엔진"), ctx);
const { WG, WG_MAPS } = ctx;

const out = new URL("../src/engine/data/", import.meta.url);
mkdirSync(new URL("maps/", out), { recursive: true });
const write = (name, value, space) => writeFileSync(new URL(name, out), JSON.stringify(value, null, space) + "\n");

const omit = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
write("nations.json", Object.fromEntries(Object.entries(WG.NATIONS).map(([k, n]) => [k, omit(n, ["byId"])])), 2);
write("scenarios.json", WG.SCN, 2);
write("weather.json", WG.WX, 2);
for (const m of WG_MAPS) write(`maps/${m.id}.json`, omit(m, ["hm", "wm"]));
