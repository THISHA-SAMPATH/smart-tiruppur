import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "@playwright/test";
import { assertE2EOptIn } from "./e2e/helpers/safety.mjs";

assertE2EOptIn();

const systemChromePaths = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];
const msPlaywrightDir = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, "ms-playwright")
  : "";
const hasPlaywrightBrowsers =
  Boolean(msPlaywrightDir) && fs.existsSync(msPlaywrightDir);
const hasSystemChrome = systemChromePaths.some((p) => fs.existsSync(p));

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://localhost:3100",
    trace: "on-first-retry",
    ...(hasPlaywrightBrowsers ? {} : hasSystemChrome ? { channel: "chrome" } : {}),
  },
  webServer: {
    command: "node e2e/start-server.mjs",
    url: "http://localhost:3100/login",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});

