import { expect, test } from "@playwright/test";
import {
  E2EUserRegistry,
  loginViaUI,
  withIsolatedContext,
  type CreatedTestUser,
} from "./helpers/auth";

if (process.env.RUN_BROWSER_E2E_TESTS !== "1") {
  throw new Error(
    "Refusing to run citizen-reports browser E2E suite without RUN_BROWSER_E2E_TESTS=1.",
  );
}

const SENSITIVE_PATTERNS = [
  /postgres(ql)?:\/\//i,
  /supabase\./i,
  /\bSELECT\b.*\bFROM\b/i,
  /PrismaClient/i,
  /\.tsbuildinfo|node_modules[\\/]|stack/i,
  /JWT_SECRET|RATE_LIMIT_KEY_SECRET|DATABASE_URL/i,
];

function assertNoInternalDetails(text: string) {
  for (const pattern of SENSITIVE_PATTERNS) {
    expect(text).not.toMatch(pattern);
  }
}

test.describe("Phase 1.2 Milestone 3 — Citizen Reports & Regulator Review E2E", () => {
  const registry = new E2EUserRegistry("m3_reports");

  let citizenA: CreatedTestUser;
  let citizenB: CreatedTestUser;
  let regulatorUser: CreatedTestUser;
  let submittedReportId = "";
  let submittedReportTitle = "";

  test.beforeAll(async () => {
    await registry.verifyTargetDatabase();

    citizenA = await registry.createUser({
      role: "CITIZEN",
      namePrefix: "E2ECitizenA",
      emailPrefix: "cit_a",
      organization: "E2E Noyyal Civic Group A",
    });
    citizenB = await registry.createUser({
      role: "CITIZEN",
      namePrefix: "E2ECitizenB",
      emailPrefix: "cit_b",
      organization: "E2E Noyyal Civic Group B",
    });
    regulatorUser = await registry.createUser({
      role: "REGULATOR",
      namePrefix: "E2ERegulatorM3",
      emailPrefix: "reg_m3",
      organization: "E2E TNPCB Review Desk",
    });
  });

  test.afterAll(async () => {
    await registry.cleanup();
  });

  test("1. Citizen form validates required fields, short title, and invalid coordinates", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenA.email, password: citizenA.password },
        /\/citizen$/,
      );

      await page.getByRole("button", { name: /\+ Report Environmental Issue/i }).click();

      const titleInput = page.getByPlaceholder(/Chemical odor near river embankment/i);
      const locationInput = page.getByPlaceholder(/Kasipalayam Bridge downstream embankment/i);
      const descInput = page.getByPlaceholder(/Describe the observed situation/i);
      const latInput = page.getByPlaceholder(/11\.11975/i);
      const lngInput = page.getByPlaceholder(/77\.39716/i);
      const submitBtn = page.getByRole("button", { name: "Submit Incident Report" });

      // Required HTML5 constraint blocks blank submission
      await submitBtn.click();
      const titleMissing = await titleInput.evaluate(
        (el) => (el as HTMLInputElement).validity.valueMissing,
      );
      expect(titleMissing).toBe(true);

      // Whitespace-only input triggers client trim validation error banner
      await titleInput.fill("   ");
      await locationInput.fill("Noyyal Bank");
      await descInput.fill("Whitespace title test description.");
      await submitBtn.click();
      await expect(
        page.getByText("Please fill in all required fields (title, location, and description)."),
      ).toBeVisible();

      // Short title (<3 chars) rejected cleanly by backend 400 validation
      await titleInput.fill("ab");
      await locationInput.fill("Kasipalayam Bridge");
      await descInput.fill("Short title validation check description.");
      const shortTitleResPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/citizen-reports") && res.request().method() === "POST",
      );
      await submitBtn.click();
      const shortTitleRes = await shortTitleResPromise;
      expect(shortTitleRes.status()).toBe(400);
      await expect(page.getByText("Title must be between 3 and 200 characters.")).toBeVisible();

      // Invalid out-of-range coordinates rejected cleanly by backend 400 validation
      await titleInput.fill(`Valid Title ${registry.runTag}`);
      await latInput.fill("125");
      await lngInput.fill("77.39716");
      const badCoordResPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/citizen-reports") && res.request().method() === "POST",
      );
      await submitBtn.click();
      const badCoordRes = await badCoordResPromise;
      expect(badCoordRes.status()).toBe(400);
      await expect(page.getByText("latitude must be between -90 and 90.")).toBeVisible();
    });
  });

  test("2. Citizen submits report, sees confirmation & persistence on reload, and other citizen cannot see it", async ({
    browser,
  }) => {
    submittedReportTitle = `E2E Effluent Discharge ${registry.runTag}`;
    const locationText = `Kasipalayam Bridge East ${registry.runTag}`;
    const descText = "Observed dark foam near outfall culvert during morning inspection.";

    // Citizen A submits valid report and verifies persistence on reload
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenA.email, password: citizenA.password },
        /\/citizen$/,
      );

      await page.getByRole("button", { name: /\+ Report Environmental Issue/i }).click();
      await page.getByPlaceholder(/Chemical odor near river embankment/i).fill(submittedReportTitle);
      await page.locator("form select").selectOption("Water Pollution");
      await page.getByPlaceholder(/Kasipalayam Bridge downstream embankment/i).fill(locationText);
      await page.getByPlaceholder(/Describe the observed situation/i).fill(descText);
      await page.getByPlaceholder(/11\.11975/i).fill("11.11975");
      await page.getByPlaceholder(/77\.39716/i).fill("77.39716");

      const postPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/citizen-reports") && res.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Submit Incident Report" }).click();
      const postRes = await postPromise;
      expect(postRes.status()).toBe(201);
      const postJson = (await postRes.json()) as { report: { id: string } };
      submittedReportId = postJson.report.id;
      registry.trackReportId(submittedReportId);

      await expect(page.getByText("Report Successfully Submitted!")).toBeVisible();

      const reportCard = page.locator(".card", { hasText: submittedReportTitle });
      await expect(reportCard).toBeVisible();
      await expect(reportCard).toContainText(submittedReportId);
      await expect(reportCard).toContainText("SUBMITTED");
      await expect(reportCard).toContainText("11.11975° N, 77.39716° E");

      // Sensitive reporter metadata (email, user ID, passwordHash) must not appear in citizen list UI
      const getCitizenReportsPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/citizen-reports") && res.request().method() === "GET",
      );
      await page.reload({ waitUntil: "domcontentloaded" });
      const getCitizenReportsRes = await getCitizenReportsPromise;
      expect(getCitizenReportsRes.status()).toBe(200);
      const listJson = (await getCitizenReportsRes.json()) as {
        reports: Array<Record<string, unknown>>;
      };
      const listedOwn = listJson.reports.find((r) => r.id === submittedReportId);
      expect(listedOwn).toBeTruthy();
      expect("reporterEmail" in (listedOwn || {})).toBe(false);

      await expect(page.locator(".card", { hasText: submittedReportTitle })).toBeVisible();
      await expect(page.locator("body")).not.toContainText(citizenA.email);
      await expect(page.locator("body")).not.toContainText(citizenA.id);
    });

    // Citizen B cannot see Citizen A's private report
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenB.email, password: citizenB.password },
        /\/citizen$/,
      );

      await expect(page.locator("h1")).toContainText("Public Environmental Overview");
      await expect(page.locator("text=Loading submitted citizen reports")).toBeHidden();
      await expect(page.getByText(submittedReportTitle)).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText(citizenA.email);
    });
  });

  test("3. Regulator reviews and transitions status with audit history, citizen sees update, and unauthorized user cannot patch", async ({
    browser,
  }) => {
    expect(submittedReportId).toBeTruthy();

    // Citizen B is forbidden from modifying Citizen A's report status
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenB.email, password: citizenB.password },
        /\/citizen$/,
      );
      const unauthorizedPatch = await page.request.patch(
        `/api/citizen-reports/${submittedReportId}`,
        { data: { status: "REJECTED", notes: "Unauthorized attempt" } },
      );
      expect(unauthorizedPatch.status()).toBe(403);
    });

    const reviewNote1 = `Field sampling initiated ${registry.runTag}`;
    const reviewNote2 = `Pipeline remediation verified ${registry.runTag}`;

    // Regulator updates status SUBMITTED -> UNDER_REVIEW -> RESOLVED via real UI
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: regulatorUser.email, password: regulatorUser.password },
        /\/regulator$/,
      );

      const card = page.locator(".card", { hasText: submittedReportTitle });
      await expect(card).toBeVisible();
      await expect(card).toContainText("SUBMITTED");

      const notesInput = card.getByPlaceholder(/Optional regulator notes/i);
      await notesInput.fill(reviewNote1);

      const patch1Promise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/citizen-reports/${submittedReportId}`) &&
          res.request().method() === "PATCH",
      );
      await card.getByRole("button", { name: "UNDER_REVIEW", exact: true }).click();
      expect((await patch1Promise).status()).toBe(200);

      await expect(card).toContainText("UNDER REVIEW");
      await expect(card).toContainText(reviewNote1);

      await notesInput.fill(reviewNote2);
      const patch2Promise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/citizen-reports/${submittedReportId}`) &&
          res.request().method() === "PATCH",
      );
      await card.getByRole("button", { name: "RESOLVED", exact: true }).click();
      expect((await patch2Promise).status()).toBe(200);

      await expect(card).toContainText("RESOLVED");
      await expect(card).toContainText("Regulatory Audit Trail (3 entry/entries)");
      await expect(card).toContainText(reviewNote2);
    });

    // Verify full status history persisted in PostgreSQL
    const dbHistory = await registry.client.reportStatusHistory.findMany({
      where: { reportId: submittedReportId },
      orderBy: { createdAt: "asc" },
    });
    expect(dbHistory.map((h) => h.status)).toEqual([
      "SUBMITTED",
      "UNDER_REVIEW",
      "RESOLVED",
    ]);
    expect(dbHistory[1]?.notes).toBe(reviewNote1);
    expect(dbHistory[2]?.notes).toBe(reviewNote2);

    // Citizen A reloads /citizen and observes the updated RESOLVED disposition
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenA.email, password: citizenA.password },
        /\/citizen$/,
      );
      await page.reload({ waitUntil: "domcontentloaded" });
      const card = page.locator(".card", { hasText: submittedReportTitle });
      await expect(card).toBeVisible();
      await expect(card).toContainText("RESOLVED");
    });
  });

  test("4. Citizen report UI handles simulated HTTP 503 and network errors without leaking internal details and recovers cleanly", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenA.email, password: citizenA.password },
        /\/citizen$/,
      );

      // 4a. Simulated network failure on GET /api/citizen-reports
      await page.route("**/api/citizen-reports", async (route) => {
        if (route.request().method() === "GET") {
          await route.abort("failed");
          return;
        }
        await route.fallback();
      });

      await page.reload({ waitUntil: "domcontentloaded" });
      const netErrBox = page.locator(".card", { hasText: "Action Required" });
      await expect(netErrBox).toBeVisible();
      assertNoInternalDetails((await netErrBox.textContent()) || "");
      await page.unroute("**/api/citizen-reports");

      // Reload recovers normally against live PostgreSQL
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator(".card", { hasText: submittedReportTitle })).toBeVisible();

      // 4b. Simulated HTTP 503 on POST /api/citizen-reports, then clean recovery without reload
      await page.getByRole("button", { name: /\+ Report Environmental Issue/i }).click();
      const recoveredTitle = `E2E Recovered Report ${registry.runTag}`;
      await page.getByPlaceholder(/Chemical odor near river embankment/i).fill(recoveredTitle);
      await page.getByPlaceholder(/Kasipalayam Bridge downstream embankment/i).fill("Orathapalayam");
      await page.getByPlaceholder(/Describe the observed situation/i).fill(
        "Testing recovery after transient 503 error.",
      );

      await page.route("**/api/citizen-reports", async (route) => {
        if (route.request().method() === "POST") {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Database service is temporarily unavailable." }),
          });
          return;
        }
        await route.fallback();
      });

      await page.getByRole("button", { name: "Submit Incident Report" }).click();
      const api503Box = page.locator(".card", { hasText: "Action Required" });
      await expect(api503Box).toBeVisible();
      await expect(api503Box).toContainText("Database service is temporarily unavailable.");
      assertNoInternalDetails((await api503Box.textContent()) || "");

      await page.unroute("**/api/citizen-reports");

      // User can immediately re-submit successfully through real PostgreSQL
      const recoveredPostPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/citizen-reports") && res.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Submit Incident Report" }).click();
      const recoveredPostRes = await recoveredPostPromise;
      expect(recoveredPostRes.status()).toBe(201);
      const recoveredJson = (await recoveredPostRes.json()) as { report: { id: string } };
      registry.trackReportId(recoveredJson.report.id);

      await expect(page.getByText("Report Successfully Submitted!")).toBeVisible();
      await expect(page.locator(".card", { hasText: recoveredTitle })).toBeVisible();
    });
  });
});

