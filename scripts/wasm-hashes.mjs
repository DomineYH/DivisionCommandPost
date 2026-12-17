// WASM 산출물이 내는 해시(scripts/engines.sh가 네이티브와 견준다): 인자가 없으면 모듈별 해시, 리플레이 바이트 파일을 주면 그 끝 해시.
import { readFileSync } from "node:fs";
import { coreHashes, initSync, replayHash } from "../src/api/core/pkg/rules_wasm.js";

initSync({ module: readFileSync(new URL("../src/api/core/pkg/rules_wasm_bg.wasm", import.meta.url)) });
const [replay] = process.argv.slice(2);
console.log(replay ? replayHash(readFileSync(replay)) : coreHashes().trimEnd());
