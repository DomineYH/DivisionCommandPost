import type { NextConfig } from "next";

const game = process.env.NEXT_PUBLIC_GAME_API;
if (process.env.VERCEL && game === "fake") throw new Error("NEXT_PUBLIC_GAME_API=fake는 배포할 수 없다");
const api = process.env.API_ORIGIN; // 시험에서만: Vercel에서는 vercel.json이 /api를 함수로 보낸다

// next dev가 추적 중인 AGENTS.md에 안내 블록을 써 넣지 않게 한다. 블록이 둘이라 설정도 둘이다
const nextConfig: NextConfig = {
  // 적지 않은 NEXT_PUBLIC_ 값은 빌드에 굳지 않는다. 빈 값으로라도 굳혀야 가짜 서버가 빠진다
  env: { NEXT_PUBLIC_GAME_API: game ?? "" },
  agentRules: false,
  experimental: { agentUpgrade: false },
  ...(api && { rewrites: async () => [{ source: "/api/:path*", destination: `${api}/api/:path*` }] }),
};

export default nextConfig;
