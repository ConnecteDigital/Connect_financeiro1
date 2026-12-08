import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // fontes do PDF da nota fiscal (lidas do disco na hora de gerar)
  outputFileTracingIncludes: {
    '/api/notas/**': ['./src/lib/nfse/danfse/fontes/**/*'],
  },
};

export default nextConfig;
