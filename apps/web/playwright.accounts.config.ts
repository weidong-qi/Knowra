import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'personal-accounts.spec.ts',
  workers: 1,
  retries: 0,
  outputDir: './test-results/accounts'
});
