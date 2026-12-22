import type { NextConfig } from "next";

// next dev가 추적 중인 AGENTS.md에 안내 블록을 써 넣지 않게 한다. 블록이 둘이라 설정도 둘이다
const nextConfig: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
