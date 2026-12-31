// 배포본 확인: 첫 화면이 뜨는지, 브라우저가 실은 코어와 함수의 코어가 같은 판인지, 함수가 DB에 닿는지,
// 로그인의 공개 키를 받는지.
// node scripts/check-deploy.mjs <주소>. 보호된 Preview면 공유 링크를 준다. 링크는 출력에 남기지 않는다.
import { chromium } from "@playwright/test";

const browser = await chromium.launch();
const page = await browser.newPage();
await page.addInitScript(() => {
  for (const name of ["instantiate", "instantiateStreaming"]) {
    const real = WebAssembly[name];
    WebAssembly[name] = async (...a) => {
      const r = await real.apply(WebAssembly, a);
      window.core = r.instance ?? r;
      return r;
    };
  }
});
// Playwright의 오류 문장에는 주소가 들어 있다
const first = await page.goto(process.argv[2]).catch(() => null); // 공유 링크면 여기서 쿠키를 받는다
if (!first) {
  console.error("check-deploy: 주소가 열리지 않는다");
  process.exit(1);
}
const title = await page.title();
await page.goto(`${new URL(page.url()).origin}/units`);
await page.waitForFunction(() => window.core);
const wasm = await page.evaluate(() => {
  const [at, length] = window.core.exports.versions();
  return new TextDecoder().decode(new Uint8Array(window.core.exports.memory.buffer, at, length));
});
const get = (path, headers) =>
  page.evaluate(async ([p, headers]) => {
    const r = await fetch(p, { headers });
    return { status: r.status, id: r.headers.get("x-vercel-id"), body: await r.text() };
  }, [path, headers]);
const version = await get("/api/version");
const health = await get("/api/health");
// 모르는 키로 서명했다는 토큰. 함수가 공개 키를 받았으면 401이고, 받지 못했으면 503이다
const token = `${btoa('{"alg":"ES256","kid":"check-deploy"}').replace(/=+$/, "")}.e30.AA`;
const me = await get("/api/me", { authorization: `Bearer ${token}` });
await browser.close();

const brief = (r) => ({ ...r, body: r.body.slice(0, 200) });
console.log(JSON.stringify({ first: first.status(), title, wasm, version: brief(version), health: brief(health), me: brief(me) }, null, 1));
const ok = first.ok() && version.status === 200 && version.body === wasm && health.status === 204 && me.status === 401;
console.log(ok ? "check-deploy: 통과" : "check-deploy: 실패");
process.exit(ok ? 0 : 1);
