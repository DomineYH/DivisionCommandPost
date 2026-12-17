// 규칙 코어의 WASM 빌드. pkg/는 npm run wasm이 만든다(커밋하지 않는다).
import { ApiError } from "@/api/errors";
import init, * as wasm from "@/api/core/pkg/rules_wasm";

// 브라우저에서 코어를 싣는다. 글루가 한 번만 싣고, 실패는 기억하지 않아 다음 호출이 다시 시도한다.
export async function ready(): Promise<void> {
  try {
    await init();
  } catch {
    throw new ApiError("unavailable");
  }
}

export interface Versions {
  rule: string;
  data: string;
  stateFormat: number;
}

export const versions = (): Versions => JSON.parse(wasm.versions());
