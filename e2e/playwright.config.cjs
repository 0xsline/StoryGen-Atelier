const { defineConfig } = require('@playwright/test');
const path = require('node:path');
const baseURL = 'http://127.0.0.1:15818';
const api = 'http://127.0.0.1:15305';

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: '**/*.spec.cjs',
  workers: 1,
  timeout: 180000,
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  webServer: [
    {
      cwd: '../backend',
      // Require the application without loading the user's .env.
      command: 'node -e "require(\'./src/app\').listen(15305, \'127.0.0.1\')"',
      url: api + '/api/gallery',
      env: {
        STORYGEN_DATA_DIR: path.resolve(__dirname, '.data'),
        PUBLIC_API_ORIGIN: api, GEMINI_API_KEY: '', MINIMAX_API_KEY: '', VERTEX_PROJECT_ID: '',
        LLM_PROVIDER: process.env.TEST_OLLAMA === '1' ? 'ollama' : 'gemini',
        IMAGE_PROVIDER: 'gemini', VIDEO_PROVIDER: 'vertex', TTS_PROVIDER: 'off',
      },
    },
    {
      cwd: '../frontend',
      command: 'npm run dev -- --host 127.0.0.1 --port 15818 --strictPort',
      url: baseURL,
      env: { VITE_API_BASE_URL: api + '/api' },
    },
  ],
});
