export default {
  testDir: '../tests/e2e-tests/tests/insert',
  testMatch: 'targeted-survey.spec.ts',
  outputDir: './scratch',
  use: { offline: true, launchOptions: { executablePath: process.env.CHROME_BIN } },
  projects: [{ name: 'insert' }],
};
