import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";
import { marker, needles } from "./leak";

const k = ko.account.keys;

// 보조 검사(L3): HEAP_CHECK=1일 때만 돈다. 정상 제출과 의도적 보관을 각각 여러 번 돌려 힙 스냅숏 검출을 비교한다
test.skip(!process.env.HEAP_CHECK, "힙 스냅숏 보조 검사는 HEAP_CHECK=1일 때만");

const RUNS = Number(process.env.HEAP_RUNS ?? 10);

// 강제 GC 뒤 전체 스냅숏을 파싱해 문자열 노드에서 찾는다
async function heapHolds(page: Page, ns: string[]): Promise<boolean> {
  const cdp = await page.context().newCDPSession(page);
  const chunks: string[] = [];
  cdp.on("HeapProfiler.addHeapSnapshotChunk", (e) => void chunks.push(e.chunk));
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  await cdp.detach();
  const snap = JSON.parse(chunks.join(""));
  const fields: string[] = snap.snapshot.meta.node_fields;
  const types: string[] = snap.snapshot.meta.node_types[0];
  const [typeAt, nameAt, width] = [fields.indexOf("type"), fields.indexOf("name"), fields.length];
  const stringTypes = new Set(["string", "concatenated string", "sliced string"]);
  for (let i = 0; i < snap.nodes.length; i += width)
    if (stringTypes.has(types[snap.nodes[i + typeAt]]) && ns.some((n) => snap.strings[snap.nodes[i + nameAt]].includes(n))) return true;
  return false;
}

async function registerKey(page: Page, key: string) {
  await page.goto("/settings");
  const row = page
    .getByRole("table", { name: k.caption })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: k.providers.anthropic, exact: true }) });
  await row.getByRole("button", { name: k.register }).click();
  await page.getByLabel(`${k.providers.anthropic} ${k.inputLabel}`).fill(key);
  await row.getByRole("button", { name: k.save }).click();
  await expect(row.getByRole("button", { name: k.replace })).toBeVisible();
}

test("L3: after a normal submit the heap holds no key; a deliberately kept key is found", async ({ page }) => {
  test.setTimeout(RUNS * 2 * 30_000);
  const found = { normal: 0, kept: 0 };
  for (const kind of ["normal", "kept"] as const)
    for (let i = 0; i < RUNS; i++) {
      const m = marker();
      await registerKey(page, m.full);
      if (kind === "kept") await page.evaluate((key) => void ((window as unknown as { kept: unknown }).kept = { key }), m.full);
      if (await heapHolds(page, needles(m.full, m.secret))) found[kind]++;
    }
  test.info().annotations.push({ type: "heap", description: JSON.stringify({ runs: RUNS, ...found }) });
  console.log(`L3 heap runs=${RUNS} normal-found=${found.normal} kept-found=${found.kept}`);
  expect(found).toEqual({ normal: 0, kept: RUNS });
});
