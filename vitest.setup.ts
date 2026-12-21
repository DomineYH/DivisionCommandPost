// 브라우저가 싣는 것과 같은 WASM 산출물을 테스트 파일마다 동기로 싣는다.
import { existsSync, readFileSync } from "node:fs";

const wasm = new URL("./src/api/core/pkg/rules_wasm_bg.wasm", import.meta.url);
if (!existsSync(wasm)) throw new Error("WASM 산출물(src/api/core/pkg)이 없다. 먼저 npm run wasm을 돌린다.");
const { initSync } = await import("@/api/core/pkg/rules_wasm");
initSync({ module: readFileSync(wasm) });
