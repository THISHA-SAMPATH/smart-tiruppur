import { expect, test } from "@playwright/test";
import {
  E2EUserRegistry,
  loginViaUI,
  withIsolatedContext,
  type CreatedTestUser,
} from "./helpers/auth";

if (process.env.RUN_BROWSER_E2E_TESTS !== "1") {
  throw new Error(
    "Refusing to run actions browser E2E suite without RUN_BROWSER_E2E_TESTS=1.",
  );
}

test.describe("Phase 2C.2 — Persistent Action Management & Stale-Version Conflict E2E", () => {
  const registry = new E2EUserRegistry("p2c2_actions");

  let adminUser: CreatedTestUser;
  let regulatorUser: CreatedTestUser;
  let groundwaterUser: CreatedTestUser;
  let citizenUser: CreatedTestUser;

  test.beforeAll(async () => {
    await registry.verifyTargetDatabase();

    adminUser = await registry.createUser({
      role: "ADMIN",
      namePrefix: "E2EActAdmin",
      organization: "E2E Actions Admin",
    });
    regulatorUser = await registry.createUser({
      role: "REGULATOR",
      namePrefix: "E2EActReg",
      organization: "E2E Actions Regulator",
    });
    groundwaterUser = await registry.createUser({
      role: "GROUNDWATER_OFFICER",
      namePrefix: "E2EActGW",
      organization: "E2E Actions CGWB",
    });
    citizenUser = await registry.createUser({
      role: "CITIZEN",
      namePrefix: "E2EActCit",
      organization: "E2E Actions Citizen",
    });

    // Both adminUser and regulatorUser commit immutable ActionAuditEntry rows during tests.
    registry.markUserAsAuditAuthor(adminUser.id);
    registry.markUserAsAuditAuthor(regulatorUser.id);
  });

  test.beforeEach(async () => {
    await registry.resetTestAuthMeRateLimit();
    await registry.resetTestLoginIpRateLimit();
  });

  test.afterAll(async () => {
    await registry.resetTestLoginIpRateLimit();
    await registry.cleanup();
  });

  test("1. Creating and updating an action persists across full page reload and verifies audit trail", async ({
    browser,
  }) => {
    const uniqueTitle = `E2E Persistent Culvert Clear ${registry.runTag}`;

    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: adminUser.email, password: adminUser.password },
        /\/admin$/,
      );

      await page.goto("/actions", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Action Recommendation Engine" })).toBeVisible();

      await page.getByRole("button", { name: "+ Create Action" }).click();
      const form = page.locator('[data-testid="create-action-form"]');
      await expect(form).toBeVisible();

      await form.getByLabel("Title *").fill(uniqueTitle);
      await form
        .getByLabel("Recommended Action *")
        .fill("Despatch field crew to inspect stormwater outfall D-210.");
      await form
        .getByLabel("Justification / Trigger Reason *")
        .fill("Persisted EC threshold exceedance in Sector 4.");

      const postPromise = page.waitForResponse(
        (res) => res.url().includes("/api/actions") && res.request().method() === "POST",
      );
      await form.getByRole("button", { name: "Create Persisted Action" }).click();
      const postRes = await postPromise;
      expect(postRes.status()).toBe(201);

      const card = page.locator("article", { hasText: uniqueTitle });
      await expect(card).toBeVisible();
      await expect(card).toContainText("v1");
      await expect(card.getByTestId("action-status-badge")).toContainText("OPEN");

      // Multi-field update (status + notes)
      await card.getByLabel(`Status for ${uniqueTitle}`).selectOption("IN_PROGRESS");
      await card
        .getByLabel(`Notes for ${uniqueTitle}`)
        .fill("Dispatching inspection team via E2E");

      const patchPromise = page.waitForResponse(
        (res) => res.url().includes("/api/actions") && res.request().method() === "PATCH",
      );
      await card.getByRole("button", { name: "Save Update" }).click();
      const patchRes = await patchPromise;
      expect(patchRes.status()).toBe(200);

      await expect(card).toContainText("v2");
      await expect(card.getByTestId("action-status-badge")).toContainText("IN_PROGRESS");
      await expect(card).toContainText("Dispatching inspection team via E2E");

      // Reload page completely and verify persisted DB state survives
      await page.reload({ waitUntil: "domcontentloaded" });
      const reloadedCard = page.locator("article", { hasText: uniqueTitle });
      await expect(reloadedCard).toBeVisible();
      await expect(reloadedCard).toContainText("v2");
      await expect(reloadedCard.getByTestId("action-status-badge")).toContainText("IN_PROGRESS");
      await expect(reloadedCard).toContainText("Dispatching inspection team via E2E");

      // Open persisted Audit History drawer
      await reloadedCard.getByRole("button", { name: "Audit History" }).click();
      await expect(reloadedCard).toContainText("CREATED");
      await expect(reloadedCard).toContainText("UPDATED");

      // Click Verify Audit Ledger button
      const verifyPromise = page.waitForResponse((res) =>
        res.url().includes("/api/actions/ledger/verify"),
      );
      await page.getByRole("button", { name: "Verify Audit Ledger" }).click();
      const verifyRes = await verifyPromise;
      expect(verifyRes.status()).toBe(200);
      await expect(page.locator("header.workspace-header")).toContainText("Valid (");
    });
  });

  test("2. Simultaneous browser contexts enforce stale expectedVersion 409 conflict & refresh persisted state", async ({
    browser,
  }) => {
    const conflictTitle = `E2E Conflict Target ${registry.runTag}`;

    await withIsolatedContext(browser, async (adminPage) => {
      await loginViaUI(
        adminPage,
        { email: adminUser.email, password: adminUser.password },
        /\/admin$/,
      );
      await adminPage.goto("/actions", { waitUntil: "domcontentloaded" });

      // Admin creates action via UI
      await adminPage.getByRole("button", { name: "+ Create Action" }).click();
      const form = adminPage.locator('[data-testid="create-action-form"]');
      await form.getByLabel("Title *").fill(conflictTitle);
      await form
        .getByLabel("Recommended Action *")
        .fill("Concurrent version test action.");
      await form
        .getByLabel("Justification / Trigger Reason *")
        .fill("Concurrent optimistic lock test.");

      const createResPromise = adminPage.waitForResponse(
        (res) => res.url().includes("/api/actions") && res.request().method() === "POST",
      );
      await form.getByRole("button", { name: "Create Persisted Action" }).click();
      expect((await createResPromise).status()).toBe(201);

      const adminCard = adminPage.locator("article", { hasText: conflictTitle });
      await expect(adminCard).toContainText("v1");

      // Regulator opens /actions and also sees v1
      await withIsolatedContext(browser, async (regPage) => {
        await loginViaUI(
          regPage,
          { email: regulatorUser.email, password: regulatorUser.password },
          /\/regulator$/,
        );
        await regPage.goto("/actions", { waitUntil: "domcontentloaded" });
        const regCard = regPage.locator("article", { hasText: conflictTitle });
        await expect(regCard).toBeVisible();
        await expect(regCard).toContainText("v1");

        // Admin updates first -> v2 (IN_PROGRESS)
        await adminCard.getByLabel(`Status for ${conflictTitle}`).selectOption("IN_PROGRESS");
        await adminCard.getByLabel(`Notes for ${conflictTitle}`).fill("Admin won v1->v2");
        const adminPatchPromise = adminPage.waitForResponse(
          (res) => res.url().includes("/api/actions") && res.request().method() === "PATCH",
        );
        await adminCard.getByRole("button", { name: "Save Update" }).click();
        expect((await adminPatchPromise).status()).toBe(200);
        await expect(adminCard).toContainText("v2");

        // Regulator still has stale v1 in React state and tries to update -> 409 Conflict
        await regCard.getByLabel(`Status for ${conflictTitle}`).selectOption("ASSIGNED");
        await regCard.getByLabel(`Notes for ${conflictTitle}`).fill("Stale regulator edit");
        const regPatchPromise = regPage.waitForResponse(
          (res) => res.url().includes("/api/actions") && res.request().method() === "PATCH",
        );
        await regCard.getByRole("button", { name: "Save Update" }).click();
        const regPatchRes = await regPatchPromise;
        expect(regPatchRes.status()).toBe(409);

        // UI shows 409 conflict banner, rolls back stale status, and reloads v2 IN_PROGRESS
        await expect(regPage.getByTestId("action-conflict-banner")).toBeVisible();
        await expect(regCard).toContainText("v2");
        await expect(regCard.getByTestId("action-status-badge")).toContainText("IN_PROGRESS");
        await expect(regCard).toContainText("Admin won v1->v2");
      });
    });
  });

  test("3. Enforces read-only Groundwater Officer UI & blocks Citizen/API write mutations", async ({
    browser,
  }) => {
    // GROUNDWATER_OFFICER has read-only /actions UI and 403 on write APIs
    await withIsolatedContext(browser, async (gwPage) => {
      await loginViaUI(
        gwPage,
        { email: groundwaterUser.email, password: groundwaterUser.password },
        /\/groundwater$/,
      );

      await gwPage.goto("/actions", { waitUntil: "domcontentloaded" });
      await expect(gwPage.getByRole("heading", { name: "Action Recommendation Engine" })).toBeVisible();
      await expect(gwPage.getByRole("button", { name: "+ Create Action" })).toHaveCount(0);
      await expect(gwPage.getByRole("button", { name: "Save Update" })).toHaveCount(0);
      await expect(gwPage.getByRole("button", { name: "Verify Audit Ledger" })).toHaveCount(0);
      await expect(gwPage.getByText("Read-Only Access (GROUNDWATER_OFFICER)").first()).toBeVisible();

      const gwPostStatus = await gwPage.evaluate(async () => {
        const res = await fetch("/api/actions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "GW Write Denied" }),
        });
        return res.status;
      });
      expect(gwPostStatus).toBe(403);

      const gwVerifyStatus = await gwPage.evaluate(async () => {
        const res = await fetch("/api/actions/ledger/verify");
        return res.status;
      });
      expect(gwVerifyStatus).toBe(403);
    });

    // CITIZEN redirected from /actions and rejected by GET /api/actions
    await withIsolatedContext(browser, async (citPage) => {
      await loginViaUI(
        citPage,
        { email: citizenUser.email, password: citizenUser.password },
        /\/citizen$/,
      );

      await citPage.goto("/actions", { waitUntil: "domcontentloaded" });
      await expect(citPage).toHaveURL(/\/citizen$/);

      const citGetStatus = await citPage.evaluate(async () => {
        const res = await fetch("/api/actions");
        return res.status;
      });
      expect(citGetStatus).toBe(403);
    });
  });

  test("4. Reuses Idempotency-Key across failed retries and preserves label-only assignees until explicitly cleared", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const retryTitle = `E2E Retry Idempotency ${registry.runTag}`;
    const labelOnlyTitle = `E2E LabelOnly Desk ${registry.runTag}`;

    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: adminUser.email, password: adminUser.password },
        /\/admin$/,
      );

      // Seed a label-only action (assignedToUserId: null, assignedToLabel: "TNPCB Field Desk 3") via API
      const createLabelStatus = await page.evaluate(async (titleVal) => {
        const res = await fetch("/api/actions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `e2e-label-seed-${Date.now()}`,
          },
          body: JSON.stringify({
            title: titleVal,
            recommendedAction: "Inspect ZLD outflow metering station",
            responsibleDepartment: "Tamil Nadu Pollution Control Board (TNPCB)",
            urgency: "Within 24 hours",
            riskScore: 0.78,
            reason: "Testing label-only assignment preservation in UI",
            assignedToLabel: "TNPCB Field Desk 3",
            status: "ASSIGNED",
          }),
        });
        return res.status;
      }, labelOnlyTitle);
      expect(createLabelStatus).toBe(201);

      await page.goto("/actions", { waitUntil: "domcontentloaded" });

      // 4a. Label-only assignee preserved across note update & auto-refreshes Audit History
      const labelCard = page.locator("article", { hasText: labelOnlyTitle });
      await expect(labelCard).toBeVisible();
      await expect(labelCard).toContainText("TNPCB Field Desk 3");

      await labelCard.getByRole("button", { name: "Audit History" }).click();
      await expect(labelCard).toContainText("CREATED");

      await labelCard
        .getByLabel(`Notes for ${labelOnlyTitle}`)
        .fill("Note edited without clearing label");
      const preservePatchPromise = page.waitForResponse(
        (res) => res.url().includes("/api/actions") && res.request().method() === "PATCH",
      );
      await labelCard.getByRole("button", { name: "Save Update" }).click();
      expect((await preservePatchPromise).status()).toBe(200);

      await expect(labelCard).toContainText("v2");
      await expect(labelCard).toContainText("TNPCB Field Desk 3");
      await expect(labelCard).toContainText("NOTES_UPDATED");

      // Intentional clearing via selecting Unassigned ("")
      await labelCard.getByLabel(`Assignee for ${labelOnlyTitle}`).selectOption("");
      const clearPatchPromise = page.waitForResponse(
        (res) => res.url().includes("/api/actions") && res.request().method() === "PATCH",
      );
      await labelCard.getByRole("button", { name: "Save Update" }).click();
      expect((await clearPatchPromise).status()).toBe(200);
      await expect(labelCard).toContainText("v3");
      await expect(labelCard).toContainText("Unassigned");

      // 4b. POST retry reuses identical Idempotency-Key across aborted network failure
      await page.getByRole("button", { name: "+ Create Action" }).click();
      const form = page.locator('[data-testid="create-action-form"]');
      await form.getByLabel("Title *").fill(retryTitle);
      await form.getByLabel("Recommended Action *").fill("Test POST retry key reuse");
      await form.getByLabel("Justification / Trigger Reason *").fill("Transient outage simulation");

      const postKeys: string[] = [];
      let failFirstPost = true;
      await page.route("**/api/actions", async (route) => {
        if (route.request().method() === "POST" && failFirstPost) {
          failFirstPost = false;
          const key = route.request().headers()["idempotency-key"];
          if (key) postKeys.push(key);
          await route.abort("failed");
          return;
        }
        if (route.request().method() === "POST") {
          const key = route.request().headers()["idempotency-key"];
          if (key) postKeys.push(key);
        }
        await route.continue();
      });

      await form.getByRole("button", { name: "Create Persisted Action" }).click();
      await expect(page.getByTestId("action-error-banner")).toBeVisible();

      const postRetryResPromise = page.waitForResponse(
        (res) => res.url().includes("/api/actions") && res.request().method() === "POST",
      );
      await form.getByRole("button", { name: "Create Persisted Action" }).click();
      expect((await postRetryResPromise).status()).toBe(201);
      await page.unroute("**/api/actions");

      expect(postKeys.length).toBe(2);
      expect(postKeys[0]).toBe(postKeys[1]);

      // 4c. PATCH retry reuses identical Idempotency-Key across 503 failure & rolls back optimistic status
      const retryCard = page.locator("article", { hasText: retryTitle });
      await expect(retryCard).toBeVisible();

      const patchKeys: string[] = [];
      let failFirstPatch = true;
      await page.route("**/api/actions", async (route) => {
        if (route.request().method() === "PATCH") {
          const key = route.request().headers()["idempotency-key"];
          if (key) patchKeys.push(key);
          if (failFirstPatch) {
            failFirstPatch = false;
            await route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({ error: "Database service is temporarily unavailable." }),
            });
            return;
          }
        }
        await route.continue();
      });

      await retryCard.getByLabel(`Status for ${retryTitle}`).selectOption("IN_PROGRESS");
      await retryCard.getByRole("button", { name: "Save Update" }).click();
      await expect(page.getByTestId("action-error-banner")).toBeVisible();
      // Persisted status badge rolls back cleanly to OPEN
      await expect(retryCard.getByTestId("action-status-badge")).toContainText("OPEN");

      const patchRetryResPromise = page.waitForResponse(
        (res) => res.url().includes("/api/actions") && res.request().method() === "PATCH",
      );
      await retryCard.getByRole("button", { name: "Save Update" }).click();
      expect((await patchRetryResPromise).status()).toBe(200);
      await page.unroute("**/api/actions");

      expect(patchKeys.length).toBe(2);
      expect(patchKeys[0]).toBe(patchKeys[1]);
      await expect(retryCard.getByTestId("action-status-badge")).toContainText("IN_PROGRESS");
    });
  });
});

