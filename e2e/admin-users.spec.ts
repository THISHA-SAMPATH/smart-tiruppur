import { expect, test } from "@playwright/test";
import {
  E2EUserRegistry,
  loginViaUI,
  withIsolatedContext,
  type CreatedTestUser,
} from "./helpers/auth";

if (process.env.RUN_BROWSER_E2E_TESTS !== "1") {
  throw new Error(
    "Refusing to run admin-users browser E2E suite without RUN_BROWSER_E2E_TESTS=1.",
  );
}

const SENSITIVE_PATTERNS = [
  /postgres(ql)?:\/\//i,
  /supabase\./i,
  /\bSELECT\b.*\bFROM\b/i,
  /PrismaClient/i,
  /JWT_SECRET|RATE_LIMIT_KEY_SECRET|DATABASE_URL/i,
];

function assertNoInternalDetails(text: string) {
  for (const pattern of SENSITIVE_PATTERNS) {
    expect(text).not.toMatch(pattern);
  }
}

test.describe("Phase 1.2 Milestone 3 — Admin User Management & Failure Handling E2E", () => {
  const registry = new E2EUserRegistry("m3_admin");

  let adminUser: CreatedTestUser;
  let reportOwnerCitizen: CreatedTestUser;
  let adminStorageState: Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>>;
  let uiCreatedEmail = "";
  let uiCreatedUserId = "";

  test.beforeAll(async () => {
    await registry.verifyTargetDatabase();

    adminUser = await registry.createUser({
      role: "ADMIN",
      namePrefix: "E2EAdminM3",
      emailPrefix: "adm_m3",
      organization: "E2E Core Admin",
    });

    reportOwnerCitizen = await registry.createUser({
      role: "CITIZEN",
      namePrefix: "E2EReportOwner",
      emailPrefix: "owner_m3",
      organization: "E2E Report Owner Org",
    });

    // Seed one real PostgreSQL citizen report owned by reportOwnerCitizen for FK conflict verification
    const report = await registry.client.citizenReport.create({
      data: {
        id: `rep_${registry.runTag}_fk`,
        title: `FK Guard Report ${registry.runTag}`,
        description: "Report owned by test citizen to verify admin delete FK conflict handling.",
        pollutionType: "Water Pollution",
        locationDescription: "Mangalam Bridge",
        reporterId: reportOwnerCitizen.id,
        status: "SUBMITTED",
        statusHistory: {
          create: {
            status: "SUBMITTED",
            updatedBy: reportOwnerCitizen.name,
            notes: "Initial test submission.",
          },
        },
      },
    });
    registry.trackReportId(report.id);
  });

  test.afterAll(async () => {
    await registry.cleanup();
  });

  test("1. Admin creates user, searches/verifies role & organization, deactivates & verifies login block, and deletes user cleanly", async ({
    browser,
  }) => {
    const targetName = `E2EManaged User ${registry.runTag}`;
    const targetOrg = `E2E Monitoring Org ${registry.runTag}`;
    uiCreatedEmail = `managed.${registry.runTag}@e2e.smarttiruppur.local`;
    const targetPassword = "ManagedPass2026!";

    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: adminUser.email, password: adminUser.password },
        /\/admin$/,
      );
      adminStorageState = await page.context().storageState();

      await page.goto("/admin/users", { waitUntil: "domcontentloaded" });
      await expect(page.locator("h1")).toContainText("User & Access Management");

      // Create dedicated test user via modal form
      await page.getByRole("button", { name: "+ Create New User" }).click();
      await page.getByPlaceholder("e.g. Ramesh Kumar").fill(targetName);
      await page.getByPlaceholder("ramesh@smarttiruppur.local").fill(uiCreatedEmail);
      await page.getByPlaceholder("••••••••••••").fill(targetPassword);
      await page.locator("form select").selectOption("REGULATOR");
      await page.getByPlaceholder("e.g. TNPCB / CETP Unit").fill(targetOrg);

      const createPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/admin/users") && res.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Create Account" }).click();
      const createRes = await createPromise;
      expect(createRes.status()).toBe(201);
      const createJson = (await createRes.json()) as { user: { id: string } };
      uiCreatedUserId = createJson.user.id;
      registry.trackUserId(uiCreatedUserId);

      await expect(
        page.getByText(`User ${uiCreatedEmail} successfully created!`),
      ).toBeVisible();

      // Search & verify persisted row after reload
      await page.reload({ waitUntil: "domcontentloaded" });
      const searchBox = page.getByPlaceholder("Search by name, email, organization...");
      await searchBox.fill(uiCreatedEmail);

      const userRow = page.locator("tbody tr", { hasText: uiCreatedEmail });
      await expect(userRow).toBeVisible();
      await expect(userRow).toContainText(targetName);
      await expect(userRow).toContainText("REGULATOR");
      await expect(userRow).toContainText(targetOrg);
      await expect(userRow).toContainText("Active");

      // Deactivate user via UI and confirm state persists across reload
      const deactivatePromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/admin/users/${uiCreatedUserId}`) &&
          res.request().method() === "PATCH",
      );
      await userRow.getByRole("button", { name: "Deactivate", exact: true }).click();
      expect((await deactivatePromise).status()).toBe(200);
      await expect(userRow).toContainText("Inactive");

      await page.reload({ waitUntil: "domcontentloaded" });
      await page
        .getByPlaceholder("Search by name, email, organization...")
        .fill(uiCreatedEmail);
      await expect(page.locator("tbody tr", { hasText: uiCreatedEmail })).toContainText(
        "Inactive",
      );
    });

    // Verify deactivated account cannot log in via UI
    await withIsolatedContext(browser, async (page) => {
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await page.locator("#login-email").fill(uiCreatedEmail);
      await page.locator("#login-password").fill(targetPassword);

      const loginPromise = page.waitForResponse((res) =>
        res.url().includes("/api/auth/login"),
      );
      await page.locator("#login-submit-btn").click();
      expect((await loginPromise).status()).toBe(403);
      await expect(
        page.getByText("This user account has been deactivated."),
      ).toBeVisible();
    });

    // Delete deactivated user (no dependent reports) with native confirm() handling
    await withIsolatedContext(
      browser,
      async (page) => {
        await page.goto("/admin/users", { waitUntil: "domcontentloaded" });

        const searchBox = page.getByPlaceholder("Search by name, email, organization...");
        await searchBox.fill(uiCreatedEmail);
        const userRow = page.locator("tbody tr", { hasText: uiCreatedEmail });
        await expect(userRow).toBeVisible();

        let dialogMessage = "";
        page.once("dialog", async (dialog) => {
          dialogMessage = dialog.message();
          await dialog.accept();
        });

        const deletePromise = page.waitForResponse(
          (res) =>
            res.url().includes(`/api/admin/users/${uiCreatedUserId}`) &&
            res.request().method() === "DELETE",
        );
        await userRow.getByRole("button", { name: "Delete", exact: true }).click();
        const deleteRes = await deletePromise;
        expect(deleteRes.status()).toBe(200);
        expect(dialogMessage).toContain(uiCreatedEmail);

        await expect(page.getByText(`User ${uiCreatedEmail} deleted.`)).toBeVisible();
        await page.reload({ waitUntil: "domcontentloaded" });
        await page
          .getByPlaceholder("Search by name, email, organization...")
          .fill(uiCreatedEmail);
        await expect(page.locator("tbody tr", { hasText: uiCreatedEmail })).toHaveCount(0);
      },
      undefined,
      adminStorageState,
    );
  });

  test("2. Admin delete of user who owns a citizen report returns 409 conflict safely and preserves user", async ({
    browser,
  }) => {
    await withIsolatedContext(
      browser,
      async (page) => {
        await page.goto("/admin/users", { waitUntil: "domcontentloaded" });

        await page
          .getByPlaceholder("Search by name, email, organization...")
          .fill(reportOwnerCitizen.email);
        const ownerRow = page.locator("tbody tr", { hasText: reportOwnerCitizen.email });
        await expect(ownerRow).toBeVisible();

        page.once("dialog", async (dialog) => {
          await dialog.accept();
        });

        const conflictPromise = page.waitForResponse(
          (res) =>
            res.url().includes(`/api/admin/users/${reportOwnerCitizen.id}`) &&
            res.request().method() === "DELETE",
        );
        await ownerRow.getByRole("button", { name: "Delete", exact: true }).click();
        const conflictRes = await conflictPromise;
        expect(conflictRes.status()).toBe(409);

        await expect(
          page.getByText(
            "Cannot delete user because associated citizen reports exist. Deactivate the account instead.",
          ),
        ).toBeVisible();
        await expect(ownerRow).toBeVisible();
      },
      undefined,
      adminStorageState,
    );

    // Confirm user still exists in PostgreSQL
    const ownerInDb = await registry.client.user.findUnique({
      where: { id: reportOwnerCitizen.id },
    });
    expect(ownerInDb).toBeTruthy();
  });

  test("3. Admin user management handles simulated HTTP 503 and network outage gracefully and recovers", async ({
    browser,
  }) => {
    await withIsolatedContext(
      browser,
      async (page) => {
        // 3a. Simulate HTTP 503 on GET /api/admin/users
        await page.route("**/api/admin/users", async (route) => {
          if (route.request().method() === "GET") {
            await route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({ error: "Database service is temporarily unavailable." }),
            });
            return;
          }
          await route.fallback();
        });

        await page.goto("/admin/users", { waitUntil: "domcontentloaded" });
        const banner503 = page.locator(".error-banner", {
          hasText: "Database service is temporarily unavailable.",
        });
        await expect(banner503).toBeVisible();
        assertNoInternalDetails((await banner503.textContent()) || "");
        await page.unroute("**/api/admin/users");

        // 3b. Simulate network failure on GET /api/admin/users
        await page.route("**/api/admin/users", async (route) => {
          if (route.request().method() === "GET") {
            await route.abort("failed");
            return;
          }
          await route.fallback();
        });

        await page.reload({ waitUntil: "domcontentloaded" });
        const netErrBanner = page.locator(".error-banner").first();
        await expect(netErrBanner).toBeVisible();
        const errText = (await netErrBanner.textContent()) || "";
        expect(errText.length).toBeGreaterThan(0);
        assertNoInternalDetails(errText);
        await page.unroute("**/api/admin/users");

        // 3c. Recovery: reload fetches real PostgreSQL users cleanly
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(
          page.locator("tbody tr", { hasText: adminUser.email }),
        ).toBeVisible();
      },
      undefined,
      adminStorageState,
    );
  });

  test("4. Admin deactivation handles API errors, outage, and network failure without mutating row state", async ({
    browser,
  }) => {
    await withIsolatedContext(
      browser,
      async (page) => {
        await page.goto("/admin/users", { waitUntil: "domcontentloaded" });

        const adminRow = page.locator("tbody tr", { hasText: adminUser.email });
        const ownerRow = page.locator("tbody tr", { hasText: reportOwnerCitizen.email });
        await expect(adminRow).toBeVisible();
        await expect(ownerRow).toBeVisible();

        // 4a. Real backend 400: self-deactivation shows ErrorBanner and preserves Active state
        await adminRow.getByRole("button", { name: "Deactivate" }).click();
        const selfDeactivateBanner = page.locator(".error-banner", {
          hasText: "You cannot deactivate your own admin account.",
        });
        await expect(selfDeactivateBanner).toBeVisible();
        assertNoInternalDetails((await selfDeactivateBanner.textContent()) || "");
        await expect(adminRow).toContainText("Active");
        await expect(adminRow.getByRole("button", { name: "Deactivate" })).toBeVisible();

        // 4b. Simulated HTTP 503 on PATCH /api/admin/users/:id
        await page.route("**/api/admin/users/*", async (route) => {
          if (route.request().method() === "PATCH") {
            await route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({ error: "Database service is temporarily unavailable." }),
            });
            return;
          }
          await route.fallback();
        });

        await ownerRow.getByRole("button", { name: "Deactivate" }).click();
        const unavailableBanner = page.locator(".error-banner", {
          hasText: "Database service is temporarily unavailable.",
        });
        await expect(unavailableBanner).toBeVisible();
        assertNoInternalDetails((await unavailableBanner.textContent()) || "");
        await expect(ownerRow).toContainText("Active");
        await expect(ownerRow.getByRole("button", { name: "Deactivate" })).toBeVisible();
        await page.unroute("**/api/admin/users/*");

        // 4c. Simulated network failure on PATCH /api/admin/users/:id
        await page.route("**/api/admin/users/*", async (route) => {
          if (route.request().method() === "PATCH") {
            await route.abort("failed");
            return;
          }
          await route.fallback();
        });

        await ownerRow.getByRole("button", { name: "Deactivate" }).click();
        const networkBanner = page.locator(".error-banner", {
          hasText: "Failed to update user status.",
        });
        await expect(networkBanner).toBeVisible();
        assertNoInternalDetails((await networkBanner.textContent()) || "");
        await expect(ownerRow).toContainText("Active");
        await expect(ownerRow.getByRole("button", { name: "Deactivate" })).toBeVisible();
        await page.unroute("**/api/admin/users/*");

        // 4d. Normal toggle deactivation -> reactivation succeeds against real PostgreSQL
        await ownerRow.getByRole("button", { name: "Deactivate" }).click();
        await expect(page.locator(".stale-banner")).toContainText(
          `User ${reportOwnerCitizen.email} deactivated.`,
        );
        await expect(page.locator(".error-banner")).toHaveCount(0);
        await expect(ownerRow).toContainText("Inactive");
        await expect(ownerRow.getByRole("button", { name: "Activate" })).toBeVisible();

        await ownerRow.getByRole("button", { name: "Activate" }).click();
        await expect(page.locator(".stale-banner")).toContainText(
          `User ${reportOwnerCitizen.email} activated.`,
        );
        await expect(ownerRow).toContainText("Active");
        await expect(ownerRow.getByRole("button", { name: "Deactivate" })).toBeVisible();
      },
      undefined,
      adminStorageState,
    );
  });
});
