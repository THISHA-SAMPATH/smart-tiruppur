import crypto from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  E2EUserRegistry,
  getSessionStatus,
  loginViaUI,
  logoutViaUI,
  withIsolatedContext,
  type CreatedTestUser,
} from "./helpers/auth";
import { getSharedE2EPrisma } from "./helpers/safety.mjs";

if (process.env.RUN_BROWSER_E2E_TESTS !== "1") {
  throw new Error(
    "Refusing to run auth-rbac browser E2E suite without RUN_BROWSER_E2E_TESTS=1.",
  );
}

test.describe("Phase 1.2 Milestone 2 — Authentication, Navigation & RBAC E2E", () => {
  const registry = new E2EUserRegistry("m2_auth_rbac");

  let adminUser: CreatedTestUser;
  let regulatorUser: CreatedTestUser;
  let citizenUser: CreatedTestUser;
  let industryUnit1User: CreatedTestUser;
  let groundwaterUser: CreatedTestUser;
  let deactivatedUser: CreatedTestUser;
  let regulatorStorageState: Awaited<
    ReturnType<import("@playwright/test").BrowserContext["storageState"]>
  >;

  test.beforeAll(async () => {
    await registry.verifyTargetDatabase();

    adminUser = await registry.createUser({
      role: "ADMIN",
      namePrefix: "E2EAdmin",
      organization: "E2E Core Admin",
    });
    regulatorUser = await registry.createUser({
      role: "REGULATOR",
      namePrefix: "E2ERegulator",
      organization: "E2E TNPCB",
    });
    citizenUser = await registry.createUser({
      role: "CITIZEN",
      namePrefix: "E2ECitizen",
      organization: "E2E Civic Forum",
    });
    industryUnit1User = await registry.createUser({
      role: "INDUSTRY",
      namePrefix: "E2EIndustry",
      industryUnitId: "unit_001",
      organization: "E2E Textile Unit 001",
    });
    groundwaterUser = await registry.createUser({
      role: "GROUNDWATER_OFFICER",
      namePrefix: "E2EGroundwater",
      organization: "E2E CGWB",
    });
    deactivatedUser = await registry.createUser({
      role: "CITIZEN",
      namePrefix: "E2EDeactivated",
      emailPrefix: "deactivated",
      active: false,
    });
  });

  test.beforeEach(async () => {
    await registry.resetTestAuthMeRateLimit();
  });

  test.afterAll(async () => {
    await registry.cleanup();
  });

  // -------------------------------------------------------------------------
  // Authentication scenarios (1–5)
  // -------------------------------------------------------------------------

  test("1. Valid login via UI issues session and redirects to role dashboard", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenUser.email, password: citizenUser.password },
        /\/citizen$/,
      );
      await expect(page.locator("h1")).toContainText("Public Environmental Overview");

      const session = await getSessionStatus(page);
      expect(session.status).toBe(200);
      expect(session.user?.email).toBe(citizenUser.email);
      expect(session.user?.role).toBe("CITIZEN");
      expect("passwordHash" in (session.user || {})).toBe(false);
    });
  });

  test("2. Invalid password shows a friendly error without creating a session", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await page.locator("#login-email").fill(citizenUser.email);
      await page.locator("#login-password").fill("DefinitelyWrongPassword999!");

      const resPromise = page.waitForResponse((res) =>
        res.url().includes("/api/auth/login"),
      );
      await page.locator("#login-submit-btn").click();
      const res = await resPromise;
      expect(res.status()).toBe(401);

      await expect(page).toHaveURL(/\/login/);
      await expect(page.getByText("Invalid email or password.")).toBeVisible();

      const session = await getSessionStatus(page);
      expect(session.status).toBe(401);
    });
  });

  test("3. Deactivated account cannot log in and receives controlled error", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await page.locator("#login-email").fill(deactivatedUser.email);
      await page.locator("#login-password").fill(deactivatedUser.password);

      const resPromise = page.waitForResponse((res) =>
        res.url().includes("/api/auth/login"),
      );
      await page.locator("#login-submit-btn").click();
      const res = await resPromise;
      expect(res.status()).toBe(403);

      await expect(page).toHaveURL(/\/login/);
      await expect(
        page.getByText("This user account has been deactivated."),
      ).toBeVisible();

      const session = await getSessionStatus(page);
      expect(session.status).toBe(401);
    });
  });

  test("4. Successful logout invalidates session and blocks protected routes", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenUser.email, password: citizenUser.password },
        /\/citizen$/,
      );

      await logoutViaUI(page, { userFirstName: "E2ECitizen" });

      const afterLogoutSession = await getSessionStatus(page);
      expect(afterLogoutSession.status).toBe(401);

      await page.goto("/citizen", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fcitizen/);
    });
  });

  test("5. Page refresh preserves an authenticated session", async ({ browser }) => {
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: regulatorUser.email, password: regulatorUser.password },
        /\/regulator$/,
      );
      await expect(page.locator("h1")).toContainText("Regulator Operations Centre");

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/regulator$/);
      await expect(page.locator("h1")).toContainText("Regulator Operations Centre");

      const session = await getSessionStatus(page);
      expect(session.status).toBe(200);
      expect(session.user?.role).toBe("REGULATOR");
      await expect(page.locator("nav.topnav")).toContainText("E2ERegulator");
    });
  });

  // -------------------------------------------------------------------------
  // Protected routes & RBAC scenarios (6–9)
  // -------------------------------------------------------------------------

  test("6. Unauthenticated access to protected routes redirects to login", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      const protectedRoutes = [
        "/admin",
        "/admin/users",
        "/regulator",
        "/industry",
        "/groundwater",
        "/citizen",
        "/units/unit_001",
        "/actions",
        "/predictions",
        "/steri",
        "/monitoring",
        "/evidence",
      ];

      for (const route of protectedRoutes) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(
          new RegExp(`/login\\?callbackUrl=${encodeURIComponent(route)}`),
        );
      }
    });
  });

  test("7. Authenticated users cannot access unauthorized role dashboards", async ({
    browser,
  }) => {
    // CITIZEN restrictions
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: citizenUser.email, password: citizenUser.password },
        /\/citizen$/,
      );

      for (const restricted of [
        "/admin",
        "/admin/users",
        "/regulator",
        "/industry",
        "/groundwater",
        "/actions",
        "/predictions",
        "/steri",
        "/monitoring",
        "/evidence",
        "/units/unit_001",
      ]) {
        await page.goto(restricted, { waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(/\/citizen$/);
      }
    });

    // GROUNDWATER_OFFICER restrictions
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: groundwaterUser.email, password: groundwaterUser.password },
        /\/groundwater$/,
      );

      for (const restricted of [
        "/admin",
        "/regulator",
        "/industry",
        "/citizen",
        "/monitoring",
        "/evidence",
        "/units/unit_001",
      ]) {
        await page.goto(restricted, { waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(/\/groundwater$/);
      }
    });
  });

  test("8. Industry users can access their own unit but cannot access another unit", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: industryUnit1User.email, password: industryUnit1User.password },
        /\/industry$/,
      );
      await expect(page.locator("h1")).toContainText(
        "Industry Compliance Workspace",
      );

      await page.goto("/units/unit_001", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/units\/unit_001$/);
      await expect(page.getByText("← Back to Industry Workspace")).toBeVisible();

      await page.goto("/units/unit_002", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/industry$/);

      // Industry users also cannot access citizen/regulator/admin portals
      await page.goto("/regulator", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/industry$/);
    });
  });

  test("9. Authorized roles can access their permitted dashboards", async ({
    browser,
  }) => {
    // ADMIN has access to admin, regulator, industry, groundwater, citizen, monitoring, evidence, units
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: adminUser.email, password: adminUser.password },
        /\/admin$/,
      );
      await expect(page.locator("h1")).toContainText("Admin Dashboard");

      for (const allowed of [
        { path: "/admin/users", text: "User & Access Management" },
        { path: "/regulator", text: "Regulator Operations Centre" },
        { path: "/industry", text: "Industry Compliance Workspace" },
        { path: "/groundwater", text: "Groundwater Outlook" },
        { path: "/citizen", text: "Public Environmental Overview" },
      ]) {
        await page.goto(allowed.path, { waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(new RegExp(`${allowed.path}$`));
        await expect(page.locator("h1")).toContainText(allowed.text);
      }
    });

    // REGULATOR can access /regulator, /groundwater, /monitoring, /evidence, /units/unit_001, but not /admin or /citizen
    await withIsolatedContext(browser, async (page) => {
      await loginViaUI(
        page,
        { email: regulatorUser.email, password: regulatorUser.password },
        /\/regulator$/,
      );

      for (const allowedPath of [
        "/groundwater",
        "/actions",
        "/predictions",
        "/steri",
        "/monitoring",
        "/evidence",
        "/units/unit_001",
      ]) {
        await page.goto(allowedPath, { waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(new RegExp(`${allowedPath}$`));
      }

      await page.goto("/admin", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/regulator$/);

      await page.goto("/citizen", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/regulator$/);
    });
  });

  // -------------------------------------------------------------------------
  // Navigation scenarios (10–12)
  // -------------------------------------------------------------------------

  test("10. Public navigation and unauthenticated GIS data access work", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      const pageErrors: string[] = [];
      page.on("pageerror", (err) => pageErrors.push(err.message));

      // Verify /geo public static GIS dataset returns 200 without auth
      const geoRes = await page.request.get("/geo/noyyal-river.geojson");
      expect(geoRes.status()).toBe(200);

      for (const publicRoute of ["/about", "/verify", "/map", "/simulator"]) {
        const res = await page.goto(publicRoute, { waitUntil: "domcontentloaded" });
        expect(res?.status()).toBe(200);
        await expect(page).toHaveURL(new RegExp(`${publicRoute}$`));
      }

      // Click Sign In button in top navigation to reach /login
      const signInLink = page.locator("nav.topnav").getByRole("link", { name: "Sign In" });
      await expect(signInLink).toBeVisible();
      await signInLink.click();
      await expect(page).toHaveURL(/\/login$/);
      expect(pageErrors).toEqual([]);
    });
  });

  test("11. Authenticated desktop navigation dropdowns support hover, click, keyboard, and overview links", async ({
    browser,
  }) => {
    await withIsolatedContext(
      browser,
      async (page) => {
        await loginViaUI(
          page,
          { email: regulatorUser.email, password: regulatorUser.password },
          /\/regulator$/,
        );
        regulatorStorageState = await page.context().storageState();

        const nav = page.locator("nav.topnav");
        await expect(nav.locator(".links-desktop")).toBeVisible();

        // Single click opens Intelligence dropdown and keeps it pinned open when pointer leaves;
        // clicking the trigger a second time closes it.
        const intelligenceBtn = nav.getByRole("button", { name: /Intelligence/i });
        const intelligenceMenu = page.locator("#nav-menu-intelligence");
        await expect(intelligenceBtn).toHaveAttribute("aria-haspopup", "true");
        await expect(intelligenceBtn).toHaveAttribute("aria-expanded", "false");
        await intelligenceBtn.click();
        await expect(intelligenceBtn).toHaveAttribute("aria-expanded", "true");
        await expect(intelligenceMenu).toBeVisible();

        await page.mouse.move(10, 400);
        await expect(intelligenceMenu).toBeVisible();
        await intelligenceBtn.click();
        await expect(intelligenceBtn).toHaveAttribute("aria-expanded", "false");
        await expect(intelligenceMenu).toBeHidden();

        // Move pointer away, then hover Intelligence trigger from outside to open cleanly via mouseenter
        await page.mouse.move(10, 400);
        await intelligenceBtn.hover();
        await expect(intelligenceBtn).toHaveAttribute("aria-expanded", "true");
        await expect(intelligenceMenu).toBeVisible();
        await intelligenceMenu.getByRole("link", { name: "Groundwater" }).click();
        await expect(page).toHaveURL(/\/groundwater$/);

        // Single click opens Operations dropdown and navigates to Action Engine
        const operationsBtn = nav.getByRole("button", { name: /Operations/i });
        await operationsBtn.click();
        await expect(operationsBtn).toHaveAttribute("aria-expanded", "true");
        await page.locator("#nav-menu-operations").getByRole("link", { name: "Action Engine" }).click();
        await expect(page).toHaveURL(/\/actions$/);

        // Keyboard interaction on Compliance dropdown: Enter opens, ArrowDown focuses first item,
        // Escape closes menu and restores focus to trigger button
        const complianceBtn = nav.getByRole("button", { name: /Compliance/i });
        const complianceMenu = page.locator("#nav-menu-compliance");
        await complianceBtn.focus();
        await page.keyboard.press("Enter");
        await expect(complianceBtn).toHaveAttribute("aria-expanded", "true");
        await expect(complianceMenu).toBeVisible();

        await page.keyboard.press("ArrowDown");
        await expect(complianceMenu.getByRole("link", { name: "Circularity" })).toBeFocused();

        await page.keyboard.press("Escape");
        await expect(complianceBtn).toHaveAttribute("aria-expanded", "false");
        await expect(complianceMenu).toBeHidden();
        await expect(complianceBtn).toBeFocused();

        // Re-open Compliance via click and navigate to DPP Verification
        await complianceBtn.click();
        await complianceMenu.getByRole("link", { name: "DPP Verification" }).click();
        await expect(page).toHaveURL(/\/verify$/);

        // Overview returns to REGULATOR dashboard
        await nav.getByRole("link", { name: "Overview" }).click();
        await expect(page).toHaveURL(/\/regulator$/);
      },
      { width: 1280, height: 800 },
    );
  });

  test("12. Mobile navigation drawer opens, navigates, closes, and signs out", async ({
    browser,
  }) => {
    await withIsolatedContext(
      browser,
      async (page) => {
        await loginViaUI(
          page,
          { email: citizenUser.email, password: citizenUser.password },
          /\/citizen$/,
        );

        const toggle = page.getByRole("button", { name: "Toggle navigation menu" });
        await expect(toggle).toBeVisible();
        await expect(page.locator("nav.topnav .links-desktop")).toBeHidden();
        await expect(toggle).toHaveAttribute("aria-expanded", "false");

        // Open drawer and toggle closed manually
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        const drawer = page.locator(".nav-mobile-drawer");
        await expect(drawer).toBeVisible();
        await expect(drawer).toContainText(citizenUser.name);

        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(drawer).toBeHidden();

        // Open drawer, navigate to GIS Map, and verify drawer closes on route change
        await toggle.click();
        await expect(drawer).toBeVisible();
        await drawer.getByRole("link", { name: "GIS Map" }).click();
        await expect(page).toHaveURL(/\/map$/);
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(drawer).toBeHidden();

        // Open drawer and sign out cleanly
        await logoutViaUI(page, { mobile: true, userFirstName: "E2ECitizen" });
        const afterLogout = await getSessionStatus(page);
        expect(afterLogout.status).toBe(401);
      },
      { width: 375, height: 812 },
    );
  });

  test("13. Global logout and security updates revoke existing browser contexts and block protected SSR pages", async ({
    browser,
  }) => {
    // Part A: Logout in Browser Context A globally revokes copied session in Context B
    let copiedCitizenState: Awaited<
      ReturnType<import("@playwright/test").BrowserContext["storageState"]>
    >;
    await withIsolatedContext(browser, async (pageA) => {
      await loginViaUI(
        pageA,
        { email: citizenUser.email, password: citizenUser.password },
        /\/citizen$/,
      );
      copiedCitizenState = await pageA.context().storageState();

      await withIsolatedContext(
        browser,
        async (pageB) => {
          await pageB.goto("/citizen", { waitUntil: "domcontentloaded" });
          await expect(pageB.getByRole("heading", { name: "Public Environmental Overview" })).toBeVisible();

          // Context A logs out -> bumps tokenVersion globally
          await logoutViaUI(pageA, { userFirstName: "E2ECitizen" });

          // Context B still carries old signed cookie; protected SSR pages must reject & redirect without looping
          await pageB.goto("/citizen", { waitUntil: "domcontentloaded" });
          await expect(pageB).toHaveURL(/\/login\?callbackUrl=%2Fcitizen$/);
          await expect(pageB.locator("#login-submit-btn")).toBeVisible();

          // Revoked CITIZEN is also blocked from role-restricted operational SSR pages (/actions -> /citizen -> /login)
          await pageB.goto("/actions", { waitUntil: "domcontentloaded" });
          await expect(pageB).toHaveURL(/\/login\?callbackUrl=%2Fcitizen$/);

          const sessionAfterRevoke = await getSessionStatus(pageB);
          expect(sessionAfterRevoke.status).toBe(401);

          // Public GIS page /map remains accessible
          await pageB.goto("/map", { waitUntil: "domcontentloaded" });
          await expect(pageB).toHaveURL(/\/map$/);
        },
        undefined,
        copiedCitizenState,
      );
    });

    // Part B: Admin password reset revokes Regulator's existing browser context
    expect(regulatorStorageState).toBeTruthy();
    await withIsolatedContext(browser, async (adminPage) => {
      await loginViaUI(
        adminPage,
        { email: adminUser.email, password: adminUser.password },
        /\/admin$/,
      );

      await withIsolatedContext(
        browser,
        async (regPage) => {
          await regPage.goto("/regulator", { waitUntil: "domcontentloaded" });
          await expect(
            regPage.getByRole("heading", { name: "Regulator Operations Centre" }),
          ).toBeVisible();

          const resetStatus = await adminPage.evaluate(async (regId) => {
            const res = await fetch(`/api/admin/users/${regId}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ password: "ResetRegulatorPass#2026!" }),
            });
            return res.status;
          }, regulatorUser.id);
          expect(resetStatus).toBe(200);

          // Existing regulator context is immediately blocked on protected SSR pages
          await regPage.goto("/regulator", { waitUntil: "domcontentloaded" });
          await expect(regPage).toHaveURL(/\/login\?callbackUrl=%2Fregulator$/);
          await expect(regPage.locator("#login-submit-btn")).toBeVisible();

          await regPage.goto("/monitoring", { waitUntil: "domcontentloaded" });
          await expect(regPage).toHaveURL(/\/login\?callbackUrl=%2Fmonitoring$/);

          await regPage.goto("/actions", { waitUntil: "domcontentloaded" });
          await expect(regPage).toHaveURL(/\/login\?callbackUrl=%2Factions$/);

          await regPage.goto("/predictions", { waitUntil: "domcontentloaded" });
          await expect(regPage).toHaveURL(/\/login\?callbackUrl=%2Fpredictions$/);

          await regPage.goto("/steri", { waitUntil: "domcontentloaded" });
          await expect(regPage).toHaveURL(/\/login\?callbackUrl=%2Fsteri$/);

          expect((await getSessionStatus(regPage)).status).toBe(401);
        },
        undefined,
        regulatorStorageState,
      );
    });
  });

  // -------------------------------------------------------------------------
  // Phase AUTH-1 — Citizen Registration & Login UX E2E (14–16)
  // -------------------------------------------------------------------------

  test("14. Sign up link uses in-app /signup (no mailto:/Outlook), Sign In button is explicit, and links navigate cleanly", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await expect(page.locator("#login-submit-btn")).toHaveText("Sign In");
      await expect(page.getByText(/issued directly by platform administrators/i)).toBeVisible();
      expect(await page.locator('a[href^="mailto:"]').count()).toBe(0);

      const signUpLink = page.locator("#login-signup-link");
      await expect(signUpLink).toHaveText("Sign up");
      await expect(signUpLink).toHaveAttribute("href", "/signup");

      await signUpLink.click();
      await expect(page).toHaveURL(/\/signup$/);
      await expect(page.getByRole("heading", { name: "Create Citizen Account" })).toBeVisible();
      await expect(page.getByText(/standard Citizen account/i)).toBeVisible();

      // Footer link returns cleanly to /login
      const backToLogin = page.locator("#signup-login-link");
      await expect(backToLogin).toHaveAttribute("href", "/login");
      await backToLogin.click();
      await expect(page).toHaveURL(/\/login$/);

      // Home "/" revealed login card also has zero mailto: links
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /Skip Intro/i }).click();
      await page.waitForTimeout(300);
      expect(await page.locator('a[href^="mailto:"]').count()).toBe(0);
      await expect(page.locator("#login-signup-link")).toHaveAttribute("href", "/signup");
    });
  });

  test("15. Public citizen registration creates a CITIZEN session, redirects to /citizen, and blocks privileged routes", async ({
    browser,
  }) => {
    const newCitizenEmail = `E2ESignup_${Date.now()}_${crypto.randomBytes(3).toString("hex")}@e2e.smarttiruppur.local`;
    const prisma = getSharedE2EPrisma();
    try {
      await withIsolatedContext(browser, async (page) => {
        await page.goto("/signup", { waitUntil: "domcontentloaded" });
        await page.locator("#signup-name").fill("New Civic Resident");
        await page.locator("#signup-email").fill(newCitizenEmail);
        await page.locator("#signup-password").fill("CivicWater#2026");
        await page.locator("#signup-confirm-password").fill("CivicWater#2026");

        const regResPromise = page.waitForResponse((r) => r.url().includes("/api/auth/register"));
        await page.locator("#signup-submit-btn").click();
        const regRes = await regResPromise;
        expect(regRes.status()).toBe(201);

        await page.waitForURL(/\/citizen$/, { timeout: 15_000 });
        await expect(page.locator("h1")).toContainText("Public Environmental Overview");

        const session = await getSessionStatus(page);
        expect(session.status).toBe(200);
        expect(session.user?.email).toBe(newCitizenEmail.toLowerCase());
        expect(session.user?.role).toBe("CITIZEN");

        // Newly registered citizen cannot access ADMIN or REGULATOR routes
        await page.goto("/admin", { waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(/\/citizen$/);
        await page.goto("/regulator", { waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(/\/citizen$/);

        // Duplicate registration rejects uniformly even against existing privileged user email
        await logoutViaUI(page, { userFirstName: "New" });
        await page.goto("/signup", { waitUntil: "domcontentloaded" });
        await page.locator("#signup-name").fill("Duplicate Check");
        await page.locator("#signup-email").fill(regulatorUser.email.toUpperCase());
        await page.locator("#signup-password").fill("CivicWater#2026");
        await page.locator("#signup-confirm-password").fill("CivicWater#2026");
        const dupPromise = page.waitForResponse((r) => r.url().includes("/api/auth/register"));
        await page.locator("#signup-submit-btn").click();
        const dupRes = await dupPromise;
        expect(dupRes.status()).toBe(409);
        const dupAlert = page.locator('[role="alert"]:not(#__next-route-announcer__)');
        await expect(dupAlert).toContainText("An account with this email address already exists.");
        await expect(dupAlert).not.toContainText(/regulator|admin|privileged/i);
      });
    } finally {
      await prisma.user.deleteMany({
        where: { email: newCitizenEmail.toLowerCase() },
      });
    }
  });

  test("16. Signup rejects password mismatch & escalation API calls, and Login handles non-JSON errors safely", async ({
    browser,
  }) => {
    await withIsolatedContext(browser, async (page) => {
      await page.goto("/signup", { waitUntil: "domcontentloaded" });
      await page.locator("#signup-name").fill("Mismatch User");
      await page.locator("#signup-email").fill("mismatch@e2e.smarttiruppur.local");
      await page.locator("#signup-password").fill("ValidPass123!");
      await page.locator("#signup-confirm-password").fill("DifferentPass123!");
      await page.locator("#signup-submit-btn").click();
      await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText("Passwords do not match.");

      // Direct API escalation attempt must be rejected with 400
      const escalationStatus = await page.evaluate(async () => {
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Esc Attacker",
            email: "esc.attacker@e2e.smarttiruppur.local",
            password: "ValidPass123!",
            role: "ADMIN",
          }),
        });
        return res.status;
      });
      expect(escalationStatus).toBe(400);

      // Non-JSON proxy/gateway response on login displays actionable error cleanly
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await page.route("**/api/auth/login", async (route) => {
        await route.fulfill({
          status: 502,
          contentType: "text/html",
          body: "<html><body>Bad Gateway</body></html>",
        });
      });
      await page.locator("#login-email").fill(citizenUser.email);
      await page.locator("#login-password").fill(citizenUser.password);
      await page.locator("#login-submit-btn").click();
      await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText(/temporarily unavailable \(502\)/i);
      await page.unroute("**/api/auth/login");
    });
  });
});
