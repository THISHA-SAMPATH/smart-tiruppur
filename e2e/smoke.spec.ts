import { expect, test } from "@playwright/test";

if (process.env.RUN_BROWSER_E2E_TESTS !== "1") {
  throw new Error(
    "Refusing to run browser E2E spec without RUN_BROWSER_E2E_TESTS=1.",
  );
}

test.describe("Milestone 1 Localhost Application Smoke Check", () => {
  test("loads localhost login and public home routes cleanly without external service dependencies", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    // Block unexpected external network calls so smoke verification remains self-contained on localhost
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

    const loginRes = await page.goto("/login", { waitUntil: "domcontentloaded" });
    expect(loginRes?.status()).toBe(200);
    await expect(page.locator("#login-email")).toBeVisible();
    await expect(page.locator("#login-password")).toBeVisible();
    await expect(page.locator("#login-submit-btn")).toBeVisible();

    const homeRes = await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(homeRes?.status()).toBe(200);
    await expect(page.locator("body")).toContainText(/NoyyalSense|Smart Tiruppur/i);

    expect(pageErrors).toEqual([]);
  });
});

