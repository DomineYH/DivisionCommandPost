import { randomBytes } from "node:crypto";
import type { BrowserContext, Page, Request, Response } from "@playwright/test";

// 키 누설 훑기 도우미. 표면 이름 → 그 표면에서 모은 글자. 판정은 표면 이름만 내놓는다(표지 값을 출력하지 않는다)
export type Surfaces = Record<string, string>;

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const random = (n: number) => Array.from(randomBytes(n), (b) => ABC[b % ABC.length]).join("");

// 62자 알파벳: 8자 창이 번들·응답 안의 글자와 우연히 겹칠 확률이 16진보다 훨씬 작다
export function marker() {
  const secret = random(32);
  return { full: `sk-ant-LEAKTEST-${secret}`, secret };
}
export const shortMarker = () => random(7);

// 전체 문자열, Base64, 무작위 부분의 연속 8자 창 전부(일부만 새는 경우)
export function needles(full: string, secret?: string): string[] {
  const out = [full, Buffer.from(full).toString("base64")];
  if (secret) for (let i = 0; i + 8 <= secret.length; i++) out.push(secret.slice(i, i + 8));
  return out;
}

// 전체 키의 앞 8자·뒤 8자. 앞 8자(sk-ant-L)는 모든 표지가 같으므로 키를 하나만 쓰는 시험에서만 바늘로 쓴다
// (표지 둘을 견주는 L1·L3에 넣으면 다른 표지에도 걸린다)
export const ends = (full: string) => [full.slice(0, 8), full.slice(-8)];

export const scan = (s: Surfaces, ns: string[]) => Object.keys(s).filter((name) => ns.some((n) => s[name].includes(n)));

// 페이지가 열리기 전에 건다. 콘솔·페이지 오류·요청·응답·이동 URL을 모은다
export class Recorder {
  private log: Record<string, string[]> = {
    console: [], pageerror: [], "navigation.url": [],
    "request.url": [], "request.headers": [], "request.body": [], "response.headers": [], "response.body": [],
  };
  private pending: Promise<void>[] = [];
  private open = new Set<string>(); // 아직 수집이 끝나지 않은 요청·응답
  private inflight = new Set<Request>(); // 아직 끝나지 않은 요청
  readonly failures: string[] = []; // 수집 실패. 빈 결과로 두지 않고 판정에서 실패시킨다
  abortedBodies = 0; // 요청 자체가 취소돼 본문이 없는 응답(이동 중 취소된 미리 가져오기 등)

  constructor(page: Page) {
    page.on("console", (m) => this.add("console", m.text()));
    page.on("pageerror", (e) => this.add("pageerror", `${e.message}\n${e.stack ?? ""}`));
    page.on("framenavigated", (f) => this.add("navigation.url", f.url()));
    page.on("requestfinished", (r) => void this.inflight.delete(r));
    page.on("requestfailed", (r) => void this.inflight.delete(r));
    page.on("request", (r) => {
      this.inflight.add(r);
      this.track(`request ${r.url()}`, async () => {
        this.add("request.url", r.url());
        this.add("request.headers", JSON.stringify(await r.allHeaders()));
        this.add("request.body", r.postDataBuffer()?.toString("utf8") ?? "");
      });
    });
    page.on("response", (r) => this.track(`response ${r.url()}`, () => this.response(r)));
  }

  private add(surface: string, text: string) {
    this.log[surface].push(text);
  }

  private track(what: string, f: () => Promise<void>) {
    this.open.add(what);
    this.pending.push(
      f().then(
        () => void this.open.delete(what),
        (e) => void (this.open.delete(what), this.failures.push(String(e).split("\n")[0])),
      ),
    );
  }

  private async response(r: Response) {
    this.add("response.headers", JSON.stringify(await r.allHeaders()));
    if (r.status() >= 300 && r.status() < 400) return; // 리디렉션 응답에는 본문이 없다
    try {
      this.add("response.body", (await r.body()).toString("utf8"));
    } catch (e) {
      if (!r.request().failure()) throw e;
      this.abortedBodies++;
    }
  }

  // 진행 중인 요청과 수집이 다 끝날 때까지 기다린다. 문서를 옮기기 전에 부르면 앞 문서의 응답 본문을 잃지 않는다
  // (옮긴 뒤 읽으면 브라우저가 본문을 버려 수집 실패가 된다). 페이지가 읽지 않은 스트리밍 응답은 끝나지 않을 수 있다:
  // 기다리다 멈추지 않고 실패로 알린다
  async settled() {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const n = this.pending.length, busy = this.inflight.size > 0;
      const step = busy ? new Promise((r) => setTimeout(r, 20)) : Promise.all(this.pending);
      const late = new Promise<"late">((r) => setTimeout(() => r("late"), Math.max(0, deadline - Date.now())));
      if ((await Promise.race([step, late])) === "late") {
        const open = [...this.open, ...[...this.inflight].map((r) => `request ${r.url()}`)];
        throw new Error(`수집 미완료: ${open.map((w) => w.split("?")[0]).join(" | ")}`);
      }
      if (!busy && !this.inflight.size && n === this.pending.length) return;
    }
  }

  // 비동기 수집이 다 끝난 뒤 페이지·저장소를 함께 찍는다
  async snapshot(page: Page, context: BrowserContext): Promise<Surfaces> {
    await this.settled();
    if (this.failures.length) throw new Error(`수집 실패: ${this.failures.join(" | ")}`);
    const inPage = await page.evaluate(async () => {
      const dump = (st: Storage) => JSON.stringify(Array.from({ length: st.length }, (_, i) => [st.key(i), st.getItem(st.key(i)!)]));
      const cache: Record<string, string[]> = { "cache.requestUrl": [], "cache.requestHeaders": [], "cache.responseHeaders": [], "cache.responseBody": [] };
      for (const name of await caches.keys()) {
        const c = await caches.open(name);
        for (const req of await c.keys()) {
          cache["cache.requestUrl"].push(req.url);
          cache["cache.requestHeaders"].push(JSON.stringify([...req.headers]));
          const res = await c.match(req);
          if (!res) throw new Error("캐시 항목을 읽지 못했다");
          cache["cache.responseHeaders"].push(JSON.stringify([...res.headers]));
          cache["cache.responseBody"].push(await res.text());
        }
      }
      return {
        inputValue: Array.from(document.querySelectorAll("input, textarea"), (e) => (e as HTMLInputElement).value).join("\n"),
        localStorage: dump(localStorage),
        sessionStorage: dump(sessionStorage),
        cookie: document.cookie,
        url: location.href,
        historyState: JSON.stringify(history.state),
        windowName: window.name,
        ...Object.fromEntries(Object.entries(cache).map(([k, v]) => [k, v.join("\n")])),
      };
    });
    const state = await context.storageState({ indexedDB: true });
    return {
      dom: await page.content(),
      ...inPage,
      cookies: JSON.stringify(state.cookies),
      // 타입에는 없지만 indexedDB: true면 origins에 IndexedDB 레코드가 함께 온다(양성 대조가 확인한다)
      indexedDB: JSON.stringify(state.origins.map((o) => ({ ...o, localStorage: undefined }))),
      ...Object.fromEntries(Object.entries(this.log).map(([k, v]) => [k, v.join("\n")])),
    };
  }
}
