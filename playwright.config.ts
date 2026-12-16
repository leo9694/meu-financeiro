import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'./tests/e2e',workers:1,timeout:35000,use:{baseURL:'http://127.0.0.1:3108',browserName:'chromium'},
  webServer:{command:'node --import tsx tests/e2e-server.ts',url:'http://127.0.0.1:3108/api/health',reuseExistingServer:false,timeout:30000}
});
