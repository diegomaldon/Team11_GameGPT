import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vitest/config';

/**
 * GameGPT · E1 · Vitest configuration.
 *
 * `environment: 'node'` is deliberate, not a leftover default. The E2 auth tests stub
 * `window` themselves with `vi.stubGlobal`, so pulling in jsdom would replace their
 * controlled stub with a real DOM and cost a second of startup per run for nothing.
 * A component test that needs a DOM should set `// @vitest-environment jsdom` per file.
 */
export default defineConfig({
  // tsconfig sets "jsx": "preserve" because Next does its own JSX transform at build time.
  // Vitest goes straight through esbuild with no Next in the pipeline, so without this a
  // .tsx test file fails at runtime with "React is not defined". `automatic` is the React
  // 17+ transform, which is what Next itself uses.
  esbuild: { jsx: 'automatic' },
  // Mirrors tsconfig "paths". Pages import through `@/`, so testing one needs it.
  resolve: { alias: { '@': dirname(fileURLToPath(import.meta.url)) } },
  test: {
    environment: 'node',
    // `.next` holds compiled copies of source files; without this, every test would be
    // discovered twice once the app has been built locally.
    // e2e/** and demo/** are Playwright suites (its .spec.ts files would otherwise match
    // Vitest's default include and blow up under the node environment).
    exclude: ['node_modules/**', '.next/**', 'e2e/**', 'demo/**'],
    coverage: {
      provider: 'v8',
      // Written to web/coverage/, which is what the CI upload-artifact step points at.
      // lcov.info also feeds the coverage job's new-code check (diff-cover).
      reportsDirectory: './coverage',
      reporter: ['text-summary', 'lcov', 'json-summary'],
      // TM11-98. Only what isn't unit-testable source; see docs/TESTING.md before adding
      // to it. Untested pages (settings, sign-in) stay in, as known debt.
      exclude: [
        'node_modules/**',
        '.next/**',
        '**/*.config.*',
        '**/*.test.*',
        '**/*.d.ts',
        // The Playwright suites, run on their own (demo/** is TM11-94's recording).
        'e2e/**',
        'demo/**',
        // Next.js shells with no logic of their own, exercised by the e2e suite.
        'app/layout.tsx',
        'app/(app)/layout.tsx',
        'app/error.tsx',
        'app/global-error.tsx',
        'app/providers.tsx',
      ],
      // TM11-98 floor: about 2 points under what main measured when the gate went in
      // (lines and statements 79.8, branches 90.0, functions 84.0), so it catches a real
      // drop without failing on noise. Raise it as coverage grows; never lower it to pass
      // a PR. New code is held to 80% separately, in CI's coverage job.
      thresholds: { lines: 78, statements: 78, branches: 88, functions: 82 },
    },
  },
});
