import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  envDir: false,
  envPrefix: 'STARZ_PUBLIC_QA_',
  // Some 3D scene tests take over 5 s, the default limit, on a busy machine.
  test: { environment: 'jsdom', setupFiles: ['./tests/setup.ts'], include: ['tests/**/*.test.tsx'], testTimeout: 30_000 },
});
