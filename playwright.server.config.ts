import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:3100";
const api = "http://127.0.0.1:3101"; // crates/server/examples/local.rs

// 실제 서버와 진짜 Supabase Auth로 도는 시험. 환경 변수는 scripts/with-supabase.sh가 준다
export default defineConfig({
  testDir: "e2e-server",
  forbidOnly: !!process.env.CI,
  use: { baseURL },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    { command: "cargo run -q -p game-server --example local", url: `${api}/api/health`, timeout: 600_000 },
    {
      command: "npm run build && bash scripts/check-bundle.sh && npm run start -- -p 3100 -H 127.0.0.1",
      url: baseURL,
      timeout: 600_000,
      env: { NEXT_PUBLIC_GAME_API: "", API_ORIGIN: api },
    },
  ],
});
