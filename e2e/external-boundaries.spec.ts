import { expect, test } from "@playwright/test";
import {
  E2EUserRegistry,
  loginViaUI,
  logoutViaUI,
  withIsolatedContext,
  type CreatedTestUser,
} from "./helpers/auth";

if (process.env.RUN_BROWSER_E2E_TESTS !== "1") {
  throw new Error(
    "Refusing to run external boundary E2E suite without RUN_BROWSER_E2E_TESTS=1.",
  );
}

const FORBIDDEN_EXTERNAL_HOSTS = [
  "vaamika-repo.onrender.com",
  "smart-tiruppur-groundwater.onrender.com",
  "noyyalsense.onrender.com",
  ":8000",
  ":8001",
  ":8002",
];

function isForbiddenDirectExternalRequest(url: string): boolean {
  return FORBIDDEN_EXTERNAL_HOSTS.some((host) => url.includes(host));
}

test.describe("Phase 2D.2A — External Proxy Boundary, Isolation & Fallback Labeling E2E", () => {
  const registry = new E2EUserRegistry("p2d2a_bounds");

  let regulatorUser: CreatedTestUser;
  let industryUser: CreatedTestUser;
  let citizenUser: CreatedTestUser;
  let industryUnassignedUser: CreatedTestUser;

  test.beforeAll(async () => {
    await registry.verifyTargetDatabase();

    regulatorUser = await registry.createUser({
      role: "REGULATOR",
      namePrefix: "E2E2DReg",
      organization: "E2E 2D Regulator",
    });
    industryUser = await registry.createUser({
      role: "INDUSTRY",
      namePrefix: "E2E2DInd",
      industryUnitId: "unit_001",
      organization: "E2E 2D Industry 001",
    });
    industryUnassignedUser = await registry.createUser({
      role: "INDUSTRY",
      namePrefix: "E2E2DIndNone",
      industryUnitId: null,
      organization: "E2E 2D Unassigned",
    });
    citizenUser = await registry.createUser({
      role: "CITIZEN",
      namePrefix: "E2E2DCit",
      organization: "E2E 2D Citizen",
    });
  });

  test.beforeEach(async () => {
    await registry.resetTestAuthMeRateLimit();
    await registry.resetTestLoginIpRateLimit();
  });

  test.afterAll(async () => {
    await registry.resetTestLoginIpRateLimit();
    await registry.cleanup();
  });

  test("1. Public /verify and /map never call external Render origins or restricted operational APIs", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      const seenExternalUrls: string[] = [];
      const seenRestrictedApiStatuses: Array<{ url: string; status: number }> = [];

      page.on("request", (req) => {
        const url = req.url();
        if (isForbiddenDirectExternalRequest(url)) {
          seenExternalUrls.push(url);
        }
      });
      page.on("response", (res) => {
        const url = res.url();
        if (url.includes("/api/ledger/") || url.includes("/api/groundwater/")) {
          seenRestrictedApiStatuses.push({ url, status: res.status() });
        }
      });

      await page.goto("/verify", { waitUntil: "domcontentloaded" });
      await expect(page.locator("h1")).toContainText("DPP Verification");
      await expect(page.locator("body")).toContainText("Single-Passport Verification Scope");
      await page.waitForTimeout(400);

      await page.goto("/map", { waitUntil: "domcontentloaded" });
      await expect(page.locator("h1")).toContainText("Tiruppur City Map");
      await page.waitForTimeout(500);

      expect(seenExternalUrls).toEqual([]);
      expect(seenRestrictedApiStatuses).toEqual([]);
    });
  });

  test("2. Authenticated Regulator workspaces route via same-origin proxies and never display false cryptographic claims", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      const seenExternalUrls: string[] = [];
      page.on("request", (req) => {
        if (isForbiddenDirectExternalRequest(req.url())) {
          seenExternalUrls.push(req.url());
        }
      });

      await loginViaUI(
        page,
        { email: regulatorUser.email, password: regulatorUser.password },
        /\/regulator$/,
      );

      for (const routePath of ["/monitoring", "/evidence", "/groundwater", "/units/unit_001"]) {
        await page.goto(routePath, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(350);
      }

      await page.goto("/units/unit_001", { waitUntil: "domcontentloaded" });
      await expect(page.locator("body")).not.toContainText("Cryptographic Chain Valid");

      expect(seenExternalUrls).toEqual([]);
    });
  });

  test("3. Enforces INDUSTRY unit scoping, fail-closed unassigned INDUSTRY, and /terrain role blocks", async ({
    browser,
  }) => {
    // Unassigned INDUSTRY fails closed on /industry and 403 on unit_001 proxy
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: industryUnassignedUser.email, password: industryUnassignedUser.password },
        /\/industry$/,
      );
      await expect(page.locator("body")).toContainText("Access has failed closed");

      const proxyRes = await page.request.get("/api/ledger/units/unit_001");
      expect(proxyRes.status()).toBe(403);
    });

    // Assigned INDUSTRY (unit_001) blocked from unit_002 API and /terrain, CITIZEN blocked from /terrain
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: industryUser.email, password: industryUser.password },
        /\/industry$/,
      );

      expect((await page.request.get("/api/ledger/units/unit_002")).status()).toBe(403);
      expect((await page.request.get("/api/ledger/events")).status()).toBe(403);
      expect((await page.request.get("/api/groundwater/zones")).status()).toBe(403);

      await page.goto("/terrain", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/industry$/);
    });

    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenUser.email, password: citizenUser.password },
        /\/citizen$/,
      );
      await page.goto("/terrain", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/citizen$/);
      await page.goto("/terrain-map-prototype", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/citizen$/);
    });
  });

  test("4. Logout purges client localStorage fallback caches cleanly and isolates User A from User B across sessions", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: regulatorUser.email, password: regulatorUser.password },
        /\/regulator$/,
      );

      await page.goto("/groundwater", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(400);

      // Simulate cached item under User A's active scope, then log out and verify purge
      await page.evaluate(() => {
        window.localStorage.setItem(
          "noyyalsense_cache_u_probe_user_a",
          JSON.stringify({
            data: [{ unit_id: "unit_001", name: "User A Confidential Cache Record" }],
            fetchedAt: new Date().toISOString(),
          }),
        );
      });

      await logoutViaUI(page, {
        userFirstName: regulatorUser.name.split(" ")[0],
      });

      const remainingKeys = await page.evaluate(() =>
        Object.keys(window.localStorage).filter((k) => k.startsWith("noyyalsense_cache_")),
      );
      expect(remainingKeys).toEqual([]);

      // Log in as User B (INDUSTRY) under simulated backend outage and verify User A cache never reappears
      await page.route("**/api/ledger/**", async (route) => {
        await route.abort();
      });
      await loginViaUI(
        page,
        { email: industryUser.email, password: industryUser.password },
        /\/industry$/,
      );
      await page.waitForTimeout(400);
      await expect(page.locator("body")).not.toContainText("User A Confidential Cache Record");
    });
  });
});
