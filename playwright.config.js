const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  globalTeardown: './tests/cleanup.js',
  timeout: 60_000,
  expect: { timeout: 5_000 },
  reporter: [['list']],
  // Every test has its own app instance and folders, so they can run side by side.
  // Performance runs alone (see "npm test"), so other tests don't distort the numbers.
  fullyParallel: true,
  workers: 4,
  projects: [
    { name: 'editor', testIgnore: /4-performance/ },
    { name: 'performance', testMatch: /4-performance/ },
  ],
});
