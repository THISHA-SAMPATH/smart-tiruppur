import assert from "node:assert/strict";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { PrismaClient, Role } from "@prisma/client";
import { expect, type Browser, type Page } from "@playwright/test";
import {
  assertE2EOptIn,
  loadDotEnvIfNeeded,
  verifyDedicatedTestDatabaseConnection,
  verifyDedicatedTestDatabaseUrl,
} from "./safety.mjs";

export interface CreatedTestUser {
  id: string;
  name: string;
  email: string;
  password: string;
  role: Role;
  industryUnitId: string | null;
  organization: string | null;
  active: boolean;
}

export interface CreateTestUserOptions {
  role: Role;
  namePrefix: string;
  emailPrefix?: string;
  password?: string;
  industryUnitId?: string | null;
  organization?: string | null;
  active?: boolean;
}

export class E2EUserRegistry {
  public readonly runTag: string;
  private readonly prisma: PrismaClient;
  private readonly createdUserIds: string[] = [];
  private seq = 0;

  constructor(runLabel = "auth") {
    assertE2EOptIn();
    loadDotEnvIfNeeded(process.cwd());
    verifyDedicatedTestDatabaseUrl();
    this.runTag = `e2e_${runLabel}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    this.prisma = new PrismaClient();
  }

  async verifyTargetDatabase(): Promise<void> {
    await verifyDedicatedTestDatabaseConnection();
  }

  async createUser(options: CreateTestUserOptions): Promise<CreatedTestUser> {
    this.seq += 1;
    const password = options.password || "E2eTestPass2026!";
    const passwordHash = await bcrypt.hash(password, 10);
    const id = `usr_${this.runTag}_${this.seq}`;
    const slug = (options.emailPrefix || options.role.toLowerCase()).replace(/[^a-z0-9_-]/g, "");
    const email = `${slug}.${this.runTag}.${this.seq}@e2e.smarttiruppur.local`;
    const name = `${options.namePrefix} ${this.seq}`;

    const created = await this.prisma.user.create({
      data: {
        id,
        name,
        email,
        passwordHash,
        role: options.role,
        industryUnitId: options.industryUnitId ?? null,
        organization: options.organization ?? `E2E ${options.role} Org`,
        active: options.active ?? true,
      },
    });
    this.createdUserIds.push(created.id);

    return {
      id: created.id,
      name: created.name,
      email: created.email,
      password,
      role: created.role,
      industryUnitId: created.industryUnitId,
      organization: created.organization,
      active: created.active,
    };
  }

  getTrackedUserIds(): readonly string[] {
    return [...this.createdUserIds];
  }

  async cleanup(): Promise<void> {
    let cleanupErr: unknown = null;
    try {
      if (this.createdUserIds.length > 0) {
        await this.prisma.user.deleteMany({
          where: { id: { in: this.createdUserIds } },
        });
        const remaining = await this.prisma.user.count({
          where: { id: { in: this.createdUserIds } },
        });
        assert.equal(
          remaining,
          0,
          `Expected 0 remaining E2E test users after cleanup, found ${remaining}`,
        );
      }
    } catch (err) {
      cleanupErr = err;
      console.error(
        `E2E cleanup failure for userIds=[${this.createdUserIds.join(",")}]`,
      );
    } finally {
      await this.prisma.$disconnect();
    }

    if (cleanupErr) {
      throw cleanupErr;
    }
  }
}

/**
 * Abort external third-party browser requests (e.g. remote CDNs or Render services)
 * while permitting all localhost test server traffic.
 */
export async function restrictBrowserToLocalhost(page: Page): Promise<void> {
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (
      url.startsWith("http://127.0.0.1:3100") ||
      url.startsWith("http://localhost:3100") ||
      url.startsWith("data:") ||
      url.startsWith("blob:")
    ) {
      await route.continue();
      return;
    }
    await route.abort();
  });
}

export async function loginViaUI(
  page: Page,
  credentials: { email: string; password: string },
  expectedPath?: string | RegExp,
): Promise<void> {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#login-email")).toBeVisible();
  await page.locator("#login-email").fill(credentials.email);
  await page.locator("#login-password").fill(credentials.password);

  const loginResponsePromise = page.waitForResponse(
    (res) => res.url().includes("/api/auth/login") && res.request().method() === "POST",
  );
  await page.locator("#login-submit-btn").click();
  const loginResponse = await loginResponsePromise;
  expect(loginResponse.status()).toBe(200);

  if (expectedPath) {
    await expect(page).toHaveURL(expectedPath);
  } else {
    await expect(page).not.toHaveURL(/\/login$/);
  }
}

export async function logoutViaUI(
  page: Page,
  options: { mobile?: boolean; userFirstName: string },
): Promise<void> {
  if (options.mobile) {
    const toggle = page.getByRole("button", { name: "Toggle navigation menu" });
    await expect(toggle).toBeVisible();
    if ((await toggle.getAttribute("aria-expanded")) !== "true") {
      await toggle.click();
    }
    const drawer = page.locator(".nav-mobile-drawer");
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Sign Out" }).click();
  } else {
    const userMenuBtn = page
      .locator("nav.topnav")
      .getByRole("button", { name: new RegExp(options.userFirstName) });
    await expect(userMenuBtn).toBeVisible();
    await userMenuBtn.click();
    await page.locator("nav.topnav").getByRole("button", { name: "Sign Out" }).click();
  }

  await expect(page).toHaveURL(/\/login/);
}

export async function getSessionStatus(page: Page): Promise<{
  status: number;
  user: Record<string, unknown> | null;
}> {
  const res = await page.request.get("/api/auth/me");
  let user: Record<string, unknown> | null = null;
  try {
    const body = (await res.json()) as { user?: Record<string, unknown> | null };
    user = body.user ?? null;
  } catch {
    user = null;
  }
  return { status: res.status(), user };
}

export async function withIsolatedContext(
  browser: Browser,
  fn: (page: Page) => Promise<void>,
  viewport: { width: number; height: number } = { width: 1280, height: 800 },
): Promise<void> {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await restrictBrowserToLocalhost(page);
  try {
    await fn(page);
  } finally {
    await context.close();
  }
}

