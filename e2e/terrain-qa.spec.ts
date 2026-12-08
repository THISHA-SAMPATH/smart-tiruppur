import fs from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  E2EUserRegistry,
  loginViaUI,
  type CreatedTestUser,
} from "./helpers/auth";

if (process.env.RUN_BROWSER_E2E_TESTS !== "1") {
  throw new Error(
    "Refusing to run terrain QA E2E suite without RUN_BROWSER_E2E_TESTS=1.",
  );
}

const SCREENSHOT_DIR = path.join(process.cwd(), "test-results", "terrain-qa");

interface QaTelemetrySnapshot {
  webglContextCreations: number;
  webglInfo: Array<{
    type: string;
    vendor: string;
    renderer: string;
    version: string;
    hasLoseContextExt: boolean;
  }>;
  activeRafCount: number;
  rafScheduledTotal: number;
  rafCancelledTotal: number;
  observerCreated: number;
  observerDisconnected: number;
  activeWindowListeners: Record<string, number>;
  activeCanvasListeners: Record<string, number>;
  canvasCount: number;
  canvasRect: { width: number; height: number } | null;
}

async function installQaTelemetry(page: Page) {
  await page.addInitScript(() => {
    const state = {
      webglContextCreations: 0,
      webglInfo: [] as Array<{
        type: string;
        vendor: string;
        renderer: string;
        version: string;
        hasLoseContextExt: boolean;
      }>,
      loseContextExts: [] as Array<WEBGL_lose_context>,
      activeRafIds: new Set<number>(),
      rafScheduledTotal: 0,
      rafCancelledTotal: 0,
      observerCreated: 0,
      observerDisconnected: 0,
      windowListenerCounts: new Map<string, number>(),
      canvasListenerCounts: new Map<string, number>(),
    };

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      contextId: string,
      ...args: unknown[]
    ) {
      const ctx = (origGetContext as (...a: unknown[]) => RenderingContext | null).apply(
        this,
        [contextId, ...args],
      );
      if (
        ctx &&
        (contextId === "webgl2" ||
          contextId === "webgl" ||
          contextId === "experimental-webgl")
      ) {
        const gl = ctx as WebGLRenderingContext;
        const alreadyTracked = (gl as unknown as { __qaTracked?: boolean }).__qaTracked;
        if (!alreadyTracked) {
          (gl as unknown as { __qaTracked?: boolean }).__qaTracked = true;
          state.webglContextCreations += 1;
          const debugExt = gl.getExtension("WEBGL_debug_renderer_info");
          const vendor = debugExt
            ? String(gl.getParameter(debugExt.UNMASKED_VENDOR_WEBGL))
            : String(gl.getParameter(gl.VENDOR));
          const renderer = debugExt
            ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL))
            : String(gl.getParameter(gl.RENDERER));
          const version = String(gl.getParameter(gl.VERSION));
          const loseExt = gl.getExtension("WEBGL_lose_context");
          if (loseExt) {
            state.loseContextExts.push(loseExt);
          }
          state.webglInfo.push({
            type: contextId,
            vendor,
            renderer,
            version,
            hasLoseContextExt: Boolean(loseExt),
          });
        }
      }
      return ctx;
    } as typeof HTMLCanvasElement.prototype.getContext;

    const origRaf = window.requestAnimationFrame.bind(window);
    const origCancelRaf = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
      state.rafScheduledTotal += 1;
      let id = 0;
      id = origRaf((ts) => {
        state.activeRafIds.delete(id);
        cb(ts);
      });
      state.activeRafIds.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id: number): void => {
      if (state.activeRafIds.has(id)) {
        state.activeRafIds.delete(id);
      }
      state.rafCancelledTotal += 1;
      origCancelRaf(id);
    };

    const OrigResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class TrackedResizeObserver extends OrigResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        super(cb);
        state.observerCreated += 1;
      }
      disconnect(): void {
        state.observerDisconnected += 1;
        super.disconnect();
      }
    };

    const origWinAdd = window.addEventListener.bind(window);
    const origWinRemove = window.removeEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
      if (
        type === "resize" ||
        type === "export-dt-figure" ||
        type === "pointermove" ||
        type === "pointercancel" ||
        type === "blur"
      ) {
        state.windowListenerCounts.set(type, (state.windowListenerCounts.get(type) ?? 0) + 1);
      }
      origWinAdd(type, listener, opts);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: boolean | EventListenerOptions) => {
      if (
        type === "resize" ||
        type === "export-dt-figure" ||
        type === "pointermove" ||
        type === "pointercancel" ||
        type === "blur"
      ) {
        state.windowListenerCounts.set(type, Math.max(0, (state.windowListenerCounts.get(type) ?? 0) - 1));
      }
      origWinRemove(type, listener, opts);
    }) as typeof window.removeEventListener;

    const TRACKED_CANVAS_EVENTS = new Set([
      "click",
      "pointerdown",
      "pointermove",
      "pointerup",
      "pointercancel",
      "mousemove",
      "mouseleave",
      "dblclick",
      "webglcontextlost",
      "webglcontextrestored",
    ]);
    const origElAdd = HTMLCanvasElement.prototype.addEventListener;
    const origElRemove = HTMLCanvasElement.prototype.removeEventListener;
    HTMLCanvasElement.prototype.addEventListener = function (
      this: HTMLCanvasElement,
      type: string,
      listener: EventListenerOrEventListenerObject,
      opts?: boolean | AddEventListenerOptions,
    ) {
      if (TRACKED_CANVAS_EVENTS.has(type)) {
        state.canvasListenerCounts.set(type, (state.canvasListenerCounts.get(type) ?? 0) + 1);
      }
      return origElAdd.call(this, type, listener, opts);
    };
    HTMLCanvasElement.prototype.removeEventListener = function (
      this: HTMLCanvasElement,
      type: string,
      listener: EventListenerOrEventListenerObject,
      opts?: boolean | EventListenerOptions,
    ) {
      if (TRACKED_CANVAS_EVENTS.has(type)) {
        state.canvasListenerCounts.set(type, Math.max(0, (state.canvasListenerCounts.get(type) ?? 0) - 1));
      }
      return origElRemove.call(this, type, listener, opts);
    };

    (window as unknown as { __qaTelemetry: unknown }).__qaTelemetry = {
      snapshot(): QaTelemetrySnapshot {
        const canvases = Array.from(document.querySelectorAll("canvas"));
        const firstRect = canvases[0]?.getBoundingClientRect();
        return {
          webglContextCreations: state.webglContextCreations,
          webglInfo: [...state.webglInfo],
          activeRafCount: state.activeRafIds.size,
          rafScheduledTotal: state.rafScheduledTotal,
          rafCancelledTotal: state.rafCancelledTotal,
          observerCreated: state.observerCreated,
          observerDisconnected: state.observerDisconnected,
          activeWindowListeners: Object.fromEntries(state.windowListenerCounts),
          activeCanvasListeners: Object.fromEntries(state.canvasListenerCounts),
          canvasCount: canvases.length,
          canvasRect: firstRect ? { width: firstRect.width, height: firstRect.height } : null,
        };
      },
      triggerContextLoss(): boolean {
        const ext = state.loseContextExts[state.loseContextExts.length - 1];
        if (!ext) return false;
        ext.loseContext();
        return true;
      },
      triggerContextRestore(): boolean {
        const ext = state.loseContextExts[state.loseContextExts.length - 1];
        if (!ext) return false;
        ext.restoreContext();
        return true;
      },
    };
  });
}

async function readTelemetry(page: Page): Promise<QaTelemetrySnapshot> {
  return page.evaluate(() => {
    const api = (window as unknown as { __qaTelemetry: { snapshot: () => QaTelemetrySnapshot } })
      .__qaTelemetry;
    return api.snapshot();
  });
}

async function openAuthenticatedTerrainPage(
  browser: Browser,
  user: CreatedTestUser,
  viewport = { width: 1440, height: 900 },
  contextOptions: { hasTouch?: boolean; isMobile?: boolean } = {},
) {
  const context = await browser.newContext({ viewport, acceptDownloads: true, ...contextOptions });
  const page = await context.newPage();

  const consoleErrors: string[] = [];
  const consoleWarnings: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  const demResponses: Array<{
    status: number;
    terrainSourceHeader: string | null;
    cacheControl: string | null;
    width?: number;
    height?: number;
    minElevation?: number;
    maxElevation?: number;
    nodataCount?: number;
    sourceType?: string;
  }> = [];
  const apiErrors: Array<{ url: string; status: number }> = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
    else if (msg.type() === "warning") consoleWarnings.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("requestfailed", (req) =>
    failedRequests.push(`${req.method()} ${req.url()}: ${req.failure()?.errorText || "failed"}`),
  );
  page.on("response", async (res) => {
    const url = res.url();
    if (url.includes("/api/terrain/dem")) {
      const entry: (typeof demResponses)[number] = {
        status: res.status(),
        terrainSourceHeader: res.headers()["x-terrain-source"] ?? null,
        cacheControl: res.headers()["cache-control"] ?? null,
      };
      if (res.status() === 200) {
        try {
          const json = await res.json();
          entry.width = json.width;
          entry.height = json.height;
          entry.minElevation = json.minElevation;
          entry.maxElevation = json.maxElevation;
          entry.nodataCount = json.metadata?.nodataCount;
          entry.sourceType = json.sourceType;
        } catch {
          // ignore parse error in observer
        }
      }
      demResponses.push(entry);
    } else if (
      url.includes("/api/") &&
      res.status() >= 400 &&
      !url.includes("/api/auth/me") &&
      !url.includes("/api/groundwater/")
    ) {
      apiErrors.push({ url, status: res.status() });
    }
  });

  await installQaTelemetry(page);
  await loginViaUI(page, { email: user.email, password: user.password }, /\/regulator$/);
  // Reset observers accumulated during pre-login /auth/me & /regulator route transitions
  consoleErrors.length = 0;
  pageErrors.length = 0;
  failedRequests.length = 0;
  apiErrors.length = 0;
  const terrainConsoleErrors: string[] = [];
  const terrainFailedRequests: string[] = [];
  page.on("requestfailed", (req) => {
    const reqUrl = req.url();
    const errText = req.failure()?.errorText || "failed";
    if (reqUrl.startsWith("http://localhost:") && errText !== "net::ERR_ABORTED") {
      terrainFailedRequests.push(`${req.method()} ${reqUrl}: ${errText}`);
    }
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      // Ignore pre-existing unconfigured external groundwater 503 or missing favicon 404; capture all other errors strictly
      if (!/status of 404|status of 503/i.test(txt)) {
        terrainConsoleErrors.push(txt);
      }
    }
  });
  await page.goto("/terrain", { waitUntil: "domcontentloaded" });

  await expect(page.locator("canvas")).toHaveCount(1, { timeout: 25_000 });
  await expect(page.getByText("Loading Tiruppur map…")).toHaveCount(0, { timeout: 25_000 });
  await page.waitForTimeout(700);

  return {
    context,
    page,
    consoleErrors: terrainConsoleErrors,
    allConsoleErrors: consoleErrors,
    consoleWarnings,
    pageErrors,
    failedRequests: terrainFailedRequests,
    demResponses,
    apiErrors,
  };
}

test.describe("Phase 3A.2E — Live Browser Visual & Functional QA of /terrain", () => {
  test.setTimeout(120_000);
  const registry = new E2EUserRegistry("p3a2e_terrain");
  let regulatorUser: CreatedTestUser;

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await registry.verifyTargetDatabase();
    regulatorUser = await registry.createUser({
      role: "REGULATOR",
      namePrefix: "E2E3ATerrainReg",
      organization: "E2E 3A.2E QA",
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

  test("1. Loads real Copernicus DEM, renders non-blank WebGL terrain, shows DSM provenance, and captures screenshots", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, demResponses, consoleErrors, pageErrors, failedRequests, apiErrors } = session;

      // Verify /api/terrain/dem response and single fetch
      expect(demResponses.length).toBe(1);
      expect(demResponses[0].status).toBe(200);
      expect(demResponses[0].terrainSourceHeader).toBe("COPERNICUS_GLO30_DSM");
      expect(demResponses[0].sourceType).toBe("REAL");
      expect(demResponses[0].width).toBe(565);
      expect(demResponses[0].height).toBe(457);
      expect(demResponses[0].minElevation).toBe(216.81);
      expect(demResponses[0].maxElevation).toBe(521.99);
      expect(demResponses[0].nodataCount).toBe(0);

      // Verify WebGL context & rendered non-uniform pixel content
      const telemetry = await readTelemetry(page);
      expect(telemetry.webglContextCreations).toBe(1);
      expect(telemetry.webglInfo.length).toBe(1);
      expect(telemetry.canvasCount).toBe(1);
      expect(telemetry.canvasRect && telemetry.canvasRect.width).toBeGreaterThan(800);
      expect(telemetry.canvasRect && telemetry.canvasRect.height).toBeGreaterThan(500);
      console.log("[QA WebGL Info]", JSON.stringify(telemetry.webglInfo[0]));

      // Verify UI displays Copernicus GLO-30 DSM labels (not procedural fallback)
      await expect(page.locator("body")).toContainText(/Copernicus GLO-30 DSM/i);
      await expect(page.locator("body")).toContainText(/GLO-30 DSM/);

      // Check Provenance Drawer text for DSM vs DTM disclosure
      await page.getByRole("button", { name: "Data Provenance" }).click();
      const provDetails = page.locator("details", { hasText: "DATA & MODEL PROVENANCE" });
      await provDetails.locator("summary").click();
      await expect(provDetails).toContainText(/Copernicus DEM GLO-30/i);
      await expect(provDetails).toContainText(/not a bare-earth DTM/i);
      await page.getByRole("button", { name: "View Layers" }).click();

      // Verify canvas pixels show varied rendered tones (terrain + city features, not blank)
      const pixelSample = await page.evaluate(() => {
        const canvas = document.querySelector("canvas") as HTMLCanvasElement | null;
        if (!canvas) return null;
        const probe = document.createElement("canvas");
        probe.width = 160;
        probe.height = 90;
        const ctx = probe.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
        const data = ctx.getImageData(0, 0, probe.width, probe.height).data;
        const uniqueBuckets = new Set<string>();
        for (let i = 0; i < data.length; i += 16) {
          uniqueBuckets.add(`${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`);
        }
        return { uniqueColorBuckets: uniqueBuckets.size };
      });
      expect(pixelSample).not.toBeNull();
      expect(pixelSample!.uniqueColorBuckets).toBeGreaterThan(6);

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "terrain-qa-initial-25d.png"),
        fullPage: false,
      });

      // Switch to 3D and Urban Core close-up preset
      await page.getByRole("button", { name: "3D", exact: true }).click();
      await page.getByRole("button", { name: "Urban Core" }).click();
      await page.waitForTimeout(900);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "terrain-qa-urban-closeup.png"),
        fullPage: false,
      });

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(failedRequests).toEqual([]);
      expect(apiErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("2. Verifies Phase 3A.2D renderer lifecycle across toggles, resizes, and repeated TABLE<->3D unmount/remount", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, demResponses, consoleErrors, pageErrors } = session;

      const t0 = await readTelemetry(page);
      expect(t0.webglContextCreations).toBe(1);
      expect(t0.activeRafCount).toBe(1);
      expect(t0.observerCreated - t0.observerDisconnected).toBe(1);

      // Toggle layers, lighting presets, and guided tasks -> ZERO new WebGL contexts or observers
      await page.getByLabel("Urban Fabric (OSM Buildings)").click();
      await page.getByLabel("Urban Fabric (OSM Buildings)").click();
      await expect(page.getByLabel("GIS Contour Lines (Unavailable)")).toBeDisabled();
      await page.getByLabel("TNPCB Stations (Metadata Only)").click();
      await page.getByLabel("TNPCB Stations (Metadata Only)").click();
      const layerPanelBox = await page.getByRole("region", { name: "Layers and Analysis Panel" }).boundingBox();
      const footerBox = await page.getByRole("region", { name: "Telemetry and Controls Strip" }).boundingBox();
      expect(layerPanelBox).not.toBeNull();
      expect(footerBox).not.toBeNull();
      expect(layerPanelBox!.y + layerPanelBox!.height).toBeLessThanOrEqual(footerBox!.y + 1);
      const duskBtn = page.getByRole("button", { name: /Dusk/i });
      await duskBtn.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
      // Confirm LayerPanel lighting button remains cleanly above .dt-footer-strip and clickable without footer overlap
      const duskBox = await duskBtn.boundingBox();
      expect(duskBox).not.toBeNull();
      expect(duskBox!.y + duskBox!.height).toBeLessThanOrEqual(footerBox!.y + 1);
      await duskBtn.click();
      await page.getByRole("button", { name: /Night/i }).click();
      await page.getByRole("button", { name: /Day/i }).click();
      await page.getByRole("button", { name: "Flood", exact: true }).click();
      await page.getByRole("button", { name: "Scenario", exact: true }).first().click();
      await page.getByRole("button", { name: "Explore", exact: true }).click();
      await page.waitForTimeout(300);

      // Viewport resizes -> ZERO new WebGL contexts or ResizeObservers
      await page.setViewportSize({ width: 1200, height: 720 });
      await page.waitForTimeout(200);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(200);

      const tAfterToggles = await readTelemetry(page);
      expect(tAfterToggles.webglContextCreations).toBe(1);
      expect(tAfterToggles.activeRafCount).toBe(1);
      expect(tAfterToggles.observerCreated).toBe(t0.observerCreated);
      expect(tAfterToggles.observerDisconnected).toBe(0);
      expect(tAfterToggles.canvasCount).toBe(1);
      expect(demResponses.length).toBe(1);

      // Repeated mount/unmount cycle via Table <-> 3D <-> Table <-> 2.5D
      for (const targetMode of ["3D", "2.5D"] as const) {
        await page.getByRole("button", { name: "Table", exact: true }).click();
        await expect(page.locator("canvas")).toHaveCount(0);
        await page.waitForTimeout(150);

        const tUnmounted = await readTelemetry(page);
        expect(tUnmounted.canvasCount).toBe(0);
        expect(tUnmounted.activeRafCount).toBe(0);
        expect(tUnmounted.observerDisconnected).toBe(tUnmounted.observerCreated);
        for (const [evt, count] of Object.entries(tUnmounted.activeWindowListeners)) {
          expect(count, `Leaked window listener ${evt} on unmount`).toBe(0);
        }
        for (const [evt, count] of Object.entries(tUnmounted.activeCanvasListeners)) {
          expect(count, `Leaked canvas listener ${evt} on unmount`).toBe(0);
        }

        await page.getByRole("button", { name: targetMode, exact: true }).click();
        await expect(page.locator("canvas")).toHaveCount(1, { timeout: 15_000 });
        await page.waitForTimeout(400);

        const tRemounted = await readTelemetry(page);
        expect(tRemounted.canvasCount).toBe(1);
        expect(tRemounted.activeRafCount).toBe(1);
        expect(tRemounted.observerCreated - tRemounted.observerDisconnected).toBe(1);
      }

      // Module-level client DEM cache prevented re-fetching /api/terrain/dem across remounts
      expect(demResponses.length).toBe(1);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("3. Exercises camera orbit/zoom, click terrain inspection, Trace mode, Figure export, and mobile responsiveness", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors } = session;
      const canvas = page.locator("canvas").first();
      const box = await canvas.boundingBox();
      assertBox: {
        expect(box).not.toBeNull();
        break assertBox;
      }

      // Close left LayerPanel temporarily so bare terrain center is unobstructed for click/orbit tests
      await page.getByRole("button", { name: "Close Layer Panel" }).click();

      // Orbit drag & zoom wheel + hover sweeps
      const cx = box!.x + box!.width * 0.58;
      const cy = box!.y + box!.height * 0.56;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 65, cy - 30, { steps: 6 });
      await page.mouse.up();
      await page.mouse.wheel(0, -180);
      await page.waitForTimeout(250);

      // Click bare terrain (avoid center cluster/markers by targeting SE / open ground)
      const terrainClickPoints = [
        { x: box!.x + box!.width * 0.72, y: box!.y + box!.height * 0.72 },
        { x: box!.x + box!.width * 0.65, y: box!.y + box!.height * 0.68 },
        { x: box!.x + box!.width * 0.42, y: box!.y + box!.height * 0.75 },
      ];
      let inspectedTerrain = false;
      for (const pt of terrainClickPoints) {
        await page.mouse.click(pt.x, pt.y);
        await page.waitForTimeout(200);
        const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
        if ((await inspector.count()) > 0) {
          const text = await inspector.innerText();
          if (text.includes("Copernicus GLO-30 DSM")) {
            inspectedTerrain = true;
            expect(text).toMatch(/ELEVATION \(m ASL\)/i);
            expect(text).toMatch(/\b\d{3}\s*m\b/);
            expect(text).toMatch(/not bare-earth DTM/i);
            await page.getByRole("button", { name: /Technical Details & Provenance/i }).click();
            await expect(inspector).toContainText(/COPERNICUS|OPEN_DATA/i);
            await page.screenshot({
              path: path.join(SCREENSHOT_DIR, "terrain-qa-inspector-dsm.png"),
              fullPage: false,
            });
            await page.getByRole("button", { name: "Close Inspector" }).click();
            break;
          }
          await page.getByRole("button", { name: "Close Inspector" }).click();
        }
      }
      expect(inspectedTerrain).toBe(true);

      // Search & Trace mode
      const searchBox = page.getByRole("textbox", { name: "Search Digital Twin locations" });
      await searchBox.fill("Unit 007");
      await page.getByText("Angeripalayam Processing 007").first().click();
      await page.waitForTimeout(250);

      await page.getByRole("button", { name: "Trace", exact: true }).click();
      await expect(page.getByText("TRACE POLLUTION", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Exit Task Focus Mode (Esc)" }).click();
      await expect(page.getByText("TRACE POLLUTION", { exact: true })).toHaveCount(0);

      // Figure PNG Export button
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download Figure PNG" }).click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/^Tiruppur_Digital_Twin_Figure_.*\.png$/);

      // Mobile viewport responsiveness check
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(450);
      await expect(page.locator("canvas")).toHaveCount(1);
      const mobileTelemetry = await readTelemetry(page);
      expect(mobileTelemetry.webglContextCreations).toBe(1);
      expect(mobileTelemetry.activeRafCount).toBe(1);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "terrain-qa-mobile.png"),
        fullPage: false,
      });

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("4. Exercises WebGL context loss and restoration cleanly without duplicating loops or canvases", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors } = session;

      const beforeLoss = await readTelemetry(page);
      expect(beforeLoss.webglInfo[0]?.hasLoseContextExt).toBe(true);
      expect(beforeLoss.activeRafCount).toBe(1);

      const lost = await page.evaluate(() => {
        const api = (window as unknown as { __qaTelemetry: { triggerContextLoss: () => boolean } })
          .__qaTelemetry;
        return api.triggerContextLoss();
      });
      expect(lost).toBe(true);
      await page.waitForTimeout(300);

      const duringLoss = await readTelemetry(page);
      expect(duringLoss.canvasCount).toBe(1);
      expect(duringLoss.activeRafCount).toBe(0);

      const restored = await page.evaluate(() => {
        const api = (window as unknown as { __qaTelemetry: { triggerContextRestore: () => boolean } })
          .__qaTelemetry;
        return api.triggerContextRestore();
      });
      expect(restored).toBe(true);
      await page.waitForTimeout(400);

      const afterRestore = await readTelemetry(page);
      expect(afterRestore.canvasCount).toBe(1);
      expect(afterRestore.webglContextCreations).toBe(1);
      expect(afterRestore.activeRafCount).toBe(1);

      expect(pageErrors).toEqual([]);
      // Three.js / Chromium emits a benign WebGL context-lost console warning when WEBGL_lose_context triggers
      const nonContextLossErrors = consoleErrors.filter(
        (msg) => !/Context Lost|webglcontextlost/i.test(msg),
      );
      expect(nonContextLossErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("5. Verifies batched clipped road network rendering, road hover/click inspection, toggles, and captures road screenshot", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors } = session;

      // Verify both road toggles work independently without recreating WebGL context
      const tngisToggle = page.getByLabel("Regional Highways (TNGIS)");
      const osmRoadsToggle = page.getByLabel("Urban Street Network (OSM)");
      await expect(tngisToggle).toBeChecked();
      await expect(osmRoadsToggle).toBeChecked();
      await tngisToggle.click();
      await expect(tngisToggle).not.toBeChecked();
      await tngisToggle.click();
      await osmRoadsToggle.click();
      await expect(osmRoadsToggle).not.toBeChecked();
      await osmRoadsToggle.click();
      await expect(osmRoadsToggle).toBeChecked();

      // Close LayerPanel and frame Urban Core to inspect urban streets/bridges cleanly
      await page.getByRole("button", { name: "Close Layer Panel" }).click();
      await page.getByRole("button", { name: "Urban Core" }).click();
      await page.waitForTimeout(900);

      const canvas = page.locator("canvas").first();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();

      // Probe central urban intersections to verify batched triangle-index hover & click road inspection
      let inspectedRoad = false;
      for (let gx = -2; gx <= 2 && !inspectedRoad; gx++) {
        for (let gy = -2; gy <= 2 && !inspectedRoad; gy++) {
          const px = box!.x + box!.width * (0.50 + gx * 0.05);
          const py = box!.y + box!.height * (0.50 + gy * 0.05);
          await page.mouse.move(px, py);
          await page.waitForTimeout(45);
          await page.mouse.click(px, py);
          await page.waitForTimeout(140);
          const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
          if ((await inspector.count()) > 0) {
            const text = await inspector.innerText();
            if (text.includes("DISPLAY WIDTH (VIS.)") && text.includes("STRUCTURE / LAYER")) {
              inspectedRoad = true;
              expect(text).toMatch(/OpenStreetMap|TNGIS/i);
              expect(text).toMatch(/m\b/);
              await page.screenshot({
                path: path.join(SCREENSHOT_DIR, "terrain-qa-roads-batched.png"),
                fullPage: false,
              });
              await page.getByRole("button", { name: "Close Inspector" }).click();
              break;
            }
            await page.getByRole("button", { name: "Close Inspector" }).click();
          }
        }
      }
      expect(inspectedRoad).toBe(true);

      const telemetry = await readTelemetry(page);
      expect(telemetry.webglContextCreations).toBe(1);
      expect(telemetry.activeRafCount).toBe(1);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("6. Verifies complete clipped batched Noyyal river network, toggle, inspection provenance, and captures screenshot", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors } = session;

      await expect(page.getByText(/Noyyal River \(OSM/i)).toBeVisible();

      // Verify independent river toggle without WebGL context recreation
      const riverToggle = page.getByLabel("Noyyal River Flow");
      await expect(riverToggle).toBeChecked();
      await riverToggle.click();
      await expect(riverToggle).not.toBeChecked();
      await riverToggle.click();
      await expect(riverToggle).toBeChecked();

      // Focus Urban Core and probe along the Noyyal corridor band in lower half of canvas
      await page.getByRole("button", { name: "Close Layer Panel" }).click();
      await page.getByRole("button", { name: "3D", exact: true }).click();
      await page.getByRole("button", { name: "Urban Core" }).click();
      await page.waitForTimeout(950);

      const canvas = page.locator("canvas").first();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();

      // Scan fine 0.006 (~5 px) vertical steps across the open Noyyal river corridor until hover tooltip hits river, then click
      let inspectedRiver = false;
      for (const xFrac of [0.62, 0.56, 0.48]) {
        if (inspectedRiver) break;
        for (let yFrac = 0.68; yFrac <= 0.94 && !inspectedRiver; yFrac += 0.006) {
          const px = box!.x + box!.width * xFrac;
          const py = box!.y + box!.height * yFrac;
          await page.mouse.move(px, py);
          await page.waitForTimeout(35);
          const riverHover = page.getByText(/Mapped OSM river/i);
          if ((await riverHover.count()) > 0) {
            await page.mouse.click(px, py);
            await page.waitForTimeout(150);
            const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
            if ((await inspector.count()) > 0) {
              const text = await inspector.innerText();
              if (text.includes("WATER SURFACE (VIS.)") && text.includes("Clipped Centerline")) {
                inspectedRiver = true;
                expect(text).toMatch(/OpenStreetMap/i);
                expect(text).toMatch(/DEPTH \/ LEVEL \/ FLOW[\s\S]*Unavailable/i);
                expect(text).toMatch(/visualization assumption|Copernicus GLO-30 DSM/i);
                await page.screenshot({
                  path: path.join(SCREENSHOT_DIR, "terrain-qa-noyyal-river.png"),
                  fullPage: false,
                });
                await page.getByRole("button", { name: "Close Inspector" }).click();
                break;
              }
              await page.getByRole("button", { name: "Close Inspector" }).click();
            }
          }
        }
      }
      expect(inspectedRiver).toBe(true);

      const telemetry = await readTelemetry(page);
      expect(telemetry.webglContextCreations).toBe(1);
      expect(telemetry.activeRafCount).toBe(1);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("7. Verifies calibrated batched OSM buildings in 2.5D and 3D modes, inspection provenance, and captures screenshots", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors } = session;

      const buildingsToggle = page.getByLabel("Urban Fabric (OSM Buildings)");
      await expect(buildingsToggle).toBeChecked();
      await buildingsToggle.click();
      await expect(buildingsToggle).not.toBeChecked();
      await buildingsToggle.click();
      await expect(buildingsToggle).toBeChecked();

      // Close layer panel and capture 2.5D urban core overview
      await page.getByRole("button", { name: "Close Layer Panel" }).click();
      await page.getByRole("button", { name: "Urban Core" }).click();
      await page.waitForTimeout(900);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "terrain-qa-buildings-25d.png"),
        fullPage: false,
      });

      // Switch to 3D mode and focus Urban Core
      await page.getByRole("button", { name: "3D", exact: true }).click();
      await page.getByRole("button", { name: "Urban Core" }).click();
      await page.waitForTimeout(950);

      const canvas = page.locator("canvas").first();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();

      // Scan central urban core cells until hover tooltip hits a batched OSM building, then inspect
      let inspectedBuilding = false;
      for (let xFrac = 0.36; xFrac <= 0.66 && !inspectedBuilding; xFrac += 0.03) {
        for (let yFrac = 0.34; yFrac <= 0.68 && !inspectedBuilding; yFrac += 0.03) {
          const px = box!.x + box!.width * xFrac;
          const py = box!.y + box!.height * yFrac;
          await page.mouse.move(px, py);
          await page.waitForTimeout(35);
          const bldgHover = page.getByText(/(RESIDENTIAL|COMMERCIAL|INDUSTRIAL|INSTITUTIONAL|RELIGIOUS) · \d+\.\d m \(/i);
          if ((await bldgHover.count()) > 0) {
            await expect(page.getByText("OpenData GIS")).toHaveCount(0);
            await page.mouse.click(px, py);
            await page.waitForTimeout(160);
            const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
            if ((await inspector.count()) > 0) {
              const text = await inspector.innerText();
              if (text.includes("SOURCE / OSM ID") && text.includes("HEIGHT PROVENANCE")) {
                inspectedBuilding = true;
                expect(text).toMatch(/OpenStreetMap · (?:way|relation)\//i);
                expect(text).toMatch(/TYPOLOGY/i);
                expect(text).toMatch(/\d+\.\d m/i);
                expect(text).toMatch(/visualization|not surveyed|not a surveyed|Copernicus GLO-30 DSM/i);
                await page.screenshot({
                  path: path.join(SCREENSHOT_DIR, "terrain-qa-buildings-3d.png"),
                  fullPage: false,
                });
                await page.getByRole("button", { name: "Close Inspector" }).click();
                break;
              }
              await page.getByRole("button", { name: "Close Inspector" }).click();
            }
          }
        }
      }
      expect(inspectedBuilding).toBe(true);

      const telemetry = await readTelemetry(page);
      expect(telemetry.webglContextCreations).toBe(1);
      expect(telemetry.activeRafCount).toBe(1);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("8. Verifies Phase 3A.3E.2 TNPCB station metadata, unavailable readings, simulation quarantine, and sim unit isolation", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors } = session;

      // 1. Default view quarantines simulated layers and keeps real TNPCB station metadata active
      const unitsToggle = page.getByLabel("Industrial Facilities (12 Demo Units)");
      const stationsToggle = page.getByLabel("TNPCB Stations (Metadata Only)");
      await expect(unitsToggle).not.toBeChecked();
      await expect(stationsToggle).toBeChecked();

      // 2. Out-of-canvas station notice (Orathapalayam Dam) is visible cleanly in LayerPanel
      await expect(page.getByText(/TNPCB Coverage \(2\/3 plotted\)/i)).toBeVisible();
      await expect(page.getByText(/Orathapalayam Dam/i)).toBeVisible();
      await expect(page.getByText(/2\/3 TNPCB stations \(metadata\)/i)).toBeVisible();

      // 3. Search & inspect Kasipalayam TNPCB station -> confirms single marker, null parameters, no COMPLIANT/92% fallbacks
      await page.getByRole("button", { name: "Close Layer Panel" }).click();
      const searchBox = page.getByRole("textbox", { name: "Search Digital Twin locations" });
      await searchBox.fill("Kasipalayam Bridge");
      await page.getByText("Noyyal River at Kasipalayam Bridge").first().click();
      await page.waitForTimeout(1150);

      // Scan centered TNPCB marker after camera flies to station in 3D view
      const canvas = page.locator("canvas").first();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      let inspectedStation = false;
      for (let dx = -45; dx <= 45 && !inspectedStation; dx += 15) {
        for (let dy = -45; dy <= 45 && !inspectedStation; dy += 15) {
          const px = box!.x + box!.width * 0.5 + dx;
          const py = box!.y + box!.height * 0.5 + dy;
          await page.mouse.move(px, py);
          await page.waitForTimeout(30);
          if ((await page.getByText(/TNPCB Station Metadata/i).count()) > 0) {
            await page.mouse.click(px, py);
            await page.waitForTimeout(160);
            const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
            if ((await inspector.count()) > 0) {
              const text = await inspector.innerText();
              if (text.includes("tnpcb_noyyal_002")) {
                inspectedStation = true;
                expect(text).toMatch(/Measurements unavailable — no observed readings supplied in the current dataset/i);
                expect(text).toMatch(/Unavailable/);
                expect(text).not.toMatch(/COMPLIANT|92% \(High\)/);
                await page.screenshot({
                  path: path.join(SCREENSHOT_DIR, "terrain-qa-tnpcb-station.png"),
                  fullPage: false,
                });
                await page.getByRole("button", { name: "Close Inspector" }).click();
              } else {
                await page.getByRole("button", { name: "Close Inspector" }).click();
              }
            }
          }
        }
      }
      expect(inspectedStation).toBe(true);

      // 4. Re-enable Demo Units -> inspect sim_unit_007 -> no ledger link & clear demo banner
      await page.getByRole("button", { name: "View Layers" }).click();
      await expect(unitsToggle).not.toBeChecked();
      await unitsToggle.click();
      await expect(unitsToggle).toBeChecked();
      await page.getByRole("button", { name: "Close Layer Panel" }).click();
      await searchBox.fill("Unit 007");
      await page.getByText("Angeripalayam Processing 007").first().click();
      await page.waitForTimeout(1150);

      let inspectedSimUnit = false;
      for (let dx = -45; dx <= 45 && !inspectedSimUnit; dx += 15) {
        for (let dy = -45; dy <= 45 && !inspectedSimUnit; dy += 15) {
          const px = box!.x + box!.width * 0.5 + dx;
          const py = box!.y + box!.height * 0.5 + dy;
          await page.mouse.move(px, py);
          await page.waitForTimeout(30);
          if ((await page.getByText(/Simulated Demo/i).count()) > 0) {
            await page.mouse.click(px, py);
            await page.waitForTimeout(160);
            const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
            if ((await inspector.count()) > 0) {
              const text = await inspector.innerText();
              if (text.includes("Simulated Demonstration Only")) {
                inspectedSimUnit = true;
                await page.getByRole("button", { name: /Technical Details & Provenance/i }).click();
                await expect(inspector).toContainText(/sim_unit_007/);
                await expect(inspector.getByText(/View Ledger SHA-256 Hash/i)).toHaveCount(0);
                await page.getByRole("button", { name: "Close Inspector" }).click();
              } else {
                await page.getByRole("button", { name: "Close Inspector" }).click();
              }
            }
          }
        }
      }
      expect(inspectedSimUnit).toBe(true);

      // 5. Zoom out from City Overview to high altitude (camera.position.y > 32) and verify low-zoom cluster selection
      await page.getByRole("button", { name: "City Overview" }).click();
      await page.waitForTimeout(1300);
      await page.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);
      for (let s = 0; s < 24; s++) {
        await page.mouse.wheel(0, 900);
        await page.waitForTimeout(45);
      }
      await page.waitForTimeout(400);
      let inspectedCluster = false;
      for (let dx = -60; dx <= 60 && !inspectedCluster; dx += 15) {
        for (let dy = -60; dy <= 60 && !inspectedCluster; dy += 15) {
          const px = box!.x + box!.width * 0.5 + dx;
          const py = box!.y + box!.height * 0.5 + dy;
          await page.mouse.move(px, py);
          await page.waitForTimeout(30);
          if ((await page.getByText(/Simulated Industrial Cluster/i).count()) > 0) {
            await page.mouse.click(px, py);
            await page.waitForTimeout(160);
            const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
            if ((await inspector.count()) > 0) {
              const text = await inspector.innerText();
              if (text.includes("Simulated Facility Cluster")) {
                inspectedCluster = true;
                await page.getByRole("button", { name: "Close Inspector" }).click();
              } else {
                await page.getByRole("button", { name: "Close Inspector" }).click();
              }
            }
          }
        }
      }
      expect(inspectedCluster).toBe(true);

      const telemetry = await readTelemetry(page);
      expect(telemetry.webglContextCreations).toBe(1);
      expect(telemetry.activeRafCount).toBe(1);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("9. Verifies Phase 3A.3E.3 batched overlays render cleanly when enabled, preserve default quarantine, and support instanced selection", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors } = session;

      // 1. Default view keeps simulated overlays off and observed/metadata layers on
      const demoMasterToggle = page.getByLabel("Show Simulated Demo Layers");
      const unitsToggle = page.getByLabel("Industrial Facilities (12 Demo Units)");
      const stationsToggle = page.getByLabel("TNPCB Stations (Metadata Only)");
      const vegetationToggle = page.getByLabel("Vegetation & Canopy (Procedural)");
      const groundwaterToggle = page.getByLabel(/FIRKA Groundwater \((Modelled|Unavailable)\)/i);

      await expect(demoMasterToggle).not.toBeChecked();
      await expect(unitsToggle).not.toBeChecked();
      await expect(vegetationToggle).not.toBeChecked();
      await expect(groundwaterToggle).not.toBeChecked();
      await expect(stationsToggle).toBeChecked();

      await page.waitForTimeout(300);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "terrain-qa-observed-default.png"),
        fullPage: false,
      });

      // 2. Enable all simulated/modelled batched overlays and verify clean render
      await demoMasterToggle.click();
      await expect(demoMasterToggle).toBeChecked();
      await expect(unitsToggle).toBeChecked();
      await expect(page.getByLabel("Discharge Paths (Simulated)")).toBeChecked();
      await expect(page.getByLabel("Pollution Transport (Simulated)")).toBeChecked();
      await expect(page.getByLabel("Source → Sensor Influence (Sim.)")).toBeChecked();
      await expect(page.getByLabel("Utility Infrastructure (Procedural)")).toBeChecked();
      await expect(vegetationToggle).toBeChecked();
      if (!(await groundwaterToggle.isDisabled())) {
        await expect(groundwaterToggle).toBeChecked();
      } else {
        await expect(groundwaterToggle).not.toBeChecked();
      }

      await page.getByRole("button", { name: "Close Layer Panel" }).click();
      await page.waitForTimeout(450);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "terrain-qa-simulated-overlays.png"),
        fullPage: false,
      });

      // 3. Select instanced simulated unit (sim_unit_007) -> verify instance selection + TRACE scale
      const searchBox = page.getByRole("textbox", { name: "Search Digital Twin locations" });
      await searchBox.fill("Unit 007");
      await page.getByText("Angeripalayam Processing 007").first().click();
      await page.waitForTimeout(1500);

      const canvas = page.locator("canvas").first();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();

      let inspectedSimUnit = false;
      const simHoverTooltip = page.getByTestId("dt-hover-tooltip").filter({ hasText: /Simulated Demo/i });
      for (let dy = -75; dy <= 45 && !inspectedSimUnit; dy += 12) {
        for (let dx = -50; dx <= 50 && !inspectedSimUnit; dx += 12) {
          const px = box!.x + box!.width * 0.5 + dx;
          const py = box!.y + box!.height * 0.5 + dy;
          await page.mouse.move(px, py);
          await page.waitForTimeout(30);
          if ((await simHoverTooltip.count()) > 0) {
            await page.mouse.click(px, py);
            await page.waitForTimeout(200);
            const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
            if ((await inspector.count()) > 0) {
              const text = await inspector.innerText();
              if (text.includes("Simulated Demonstration Only")) {
                inspectedSimUnit = true;
                await page.getByRole("button", { name: /Technical Details & Provenance/i }).click();
                await expect(inspector).toContainText(/sim_unit_007/);
                await page.screenshot({
                  path: path.join(SCREENSHOT_DIR, "terrain-qa-sim-unit-selected.png"),
                  fullPage: false,
                });
                await page.getByRole("button", { name: "Close Inspector" }).click();
              } else {
                await page.getByRole("button", { name: "Close Inspector" }).click();
              }
            }
          }
        }
      }
      expect(inspectedSimUnit).toBe(true);

      // 4. Inspect batched TNPCB station (tnpcb_noyyal_002) -> verify unavailable readings preserved
      await searchBox.fill("Kasipalayam Bridge");
      await page.getByText("Noyyal River at Kasipalayam Bridge").first().click();
      await page.waitForTimeout(1500);

      let inspectedStation = false;
      const stationHoverTooltip = page.getByTestId("dt-hover-tooltip").filter({ hasText: /TNPCB Station Metadata/i });
      for (let dy = -75; dy <= 45 && !inspectedStation; dy += 12) {
        for (let dx = -50; dx <= 50 && !inspectedStation; dx += 12) {
          const px = box!.x + box!.width * 0.5 + dx;
          const py = box!.y + box!.height * 0.5 + dy;
          await page.mouse.move(px, py);
          await page.waitForTimeout(30);
          if ((await stationHoverTooltip.count()) > 0) {
            await page.mouse.click(px, py);
            await page.waitForTimeout(180);
            const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
            if ((await inspector.count()) > 0) {
              const text = await inspector.innerText();
              if (text.includes("tnpcb_noyyal_002")) {
                inspectedStation = true;
                expect(text).toMatch(/Measurements unavailable — no observed readings supplied in the current dataset/i);
                await page.screenshot({
                  path: path.join(SCREENSHOT_DIR, "terrain-qa-tnpcb-station.png"),
                  fullPage: false,
                });
                await page.getByRole("button", { name: "Close Inspector" }).click();
              } else {
                await page.getByRole("button", { name: "Close Inspector" }).click();
              }
            }
          }
        }
      }
      expect(inspectedStation).toBe(true);

      const telemetry = await readTelemetry(page);
      expect(telemetry.webglContextCreations).toBe(1);
      expect(telemetry.activeRafCount).toBe(1);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("10. Verifies Phase 3A.4.2A analysis/role layer preservation, scenario bounds/deltas, TRACE selection, real entity actions, dynamic legend, and unavailable groundwater/contours/flood state", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors, apiErrors } = session;

      // 1. Fake contours & flat flood plane disabled; groundwater service 503 shows explicit unavailable state
      const contourToggle = page.getByLabel("GIS Contour Lines (Unavailable)");
      const floodToggle = page.getByLabel("Flood Extent Surface (Unavailable)");
      const gwToggle = page.getByLabel("FIRKA Groundwater (Unavailable)");
      await expect(contourToggle).toBeDisabled();
      await expect(contourToggle).not.toBeChecked();
      await expect(floodToggle).toBeDisabled();
      await expect(floodToggle).not.toBeChecked();
      await expect(gwToggle).toBeDisabled();
      await expect(gwToggle).not.toBeChecked();
      await expect(page.getByText(/Unavailable \(service offline\)/i)).toBeVisible();

      // Dynamic legend in baseline observed view reflects observed-only layers
      const legend = page.getByRole("region", { name: "Map Legend" });
      await expect(legend).toContainText(/Observed & mapped GIS only · Demo & modelled layers off/i);

      // 2. Analysis modes and User Role switches preserve roads, urbanRoads, buildings, and drainage
      const highwaysToggle = page.getByLabel("Regional Highways (TNGIS)");
      const urbanStreetsToggle = page.getByLabel("Urban Street Network (OSM)");
      const buildingsToggle = page.getByLabel("Urban Fabric (OSM Buildings)");
      const drainageToggle = page.getByLabel("Drainage Channels (GIS Network)");

      for (const modeLabel of [
        /STERI Spatial Risk \(Modelled\)/i,
        /Simulated Plume Scenario/i,
        /Monsoon Flood Estimate \(Modelled\)/i,
        /Observed & Mapped GIS Baseline/i,
      ]) {
        await page.getByRole("button", { name: modeLabel }).click();
        await expect(highwaysToggle).toBeChecked();
        await expect(urbanStreetsToggle).toBeChecked();
        await expect(buildingsToggle).toBeChecked();
        await expect(drainageToggle).toBeChecked();
        await expect(contourToggle).not.toBeChecked();
        await expect(floodToggle).not.toBeChecked();
      }

      const roleSelect = page.getByLabel("Select User Role View");
      for (const role of ["GROUNDWATER_OFFICER", "INDUSTRY", "CITIZEN", "REGULATOR"]) {
        await roleSelect.selectOption(role);
        await expect(highwaysToggle).toBeChecked();
        await expect(urbanStreetsToggle).toBeChecked();
        await expect(buildingsToggle).toBeChecked();
        await expect(drainageToggle).toBeChecked();
      }

      // Dynamic legend updates immediately when simulated units are enabled
      await page.getByLabel("Industrial Facilities (12 Demo Units)").click();
      await expect(legend).toContainText(/Simulated demo overlays active/i);
      await page.getByLabel("Industrial Facilities (12 Demo Units)").click();

      // 3. Scenario slider bounds (50..150 mm) & live /api/steri deltas without 400 errors
      await page.getByRole("button", { name: "Scenario", exact: true }).first().click();
      const rainfallSlider = page.getByLabel("Monsoon Rainfall Scenario Input");
      await expect(rainfallSlider).toHaveAttribute("min", "50");
      await expect(rainfallSlider).toHaveAttribute("max", "150");
      await expect(page.getByText(/Control disabled: OSM river dataset/i)).toBeVisible();

      const steriMaxPromise = page.waitForResponse(
        (res) => res.url().includes("/api/steri") && res.request().method() === "POST",
      );
      await rainfallSlider.fill("150");
      const steriMaxRes = await steriMaxPromise;
      expect(steriMaxRes.status()).toBe(200);
      await page.getByRole("button", { name: /Run Scenario Simulation/i }).click();
      await expect(page.getByText(/MODELLED STERI DELTA vs BASELINE/i)).toBeVisible();
      await expect(page.getByText(/Citywide STERI Δ/i)).toBeVisible();

      // 4. Guided TRACE auto-selects sim_unit_007 with its metadata
      await page.getByRole("button", { name: "Close Layer Panel" }).click();
      await page.getByRole("button", { name: "Trace", exact: true }).click();
      const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
      await expect(inspector).toBeVisible();
      await expect(inspector).toContainText(/Angeripalayam Processing 007/i);
      await page.getByRole("button", { name: "Exit Task Focus Mode (Esc)" }).click();

      // 5. Inspect real TNPCB station -> no Trace Pollution button, Focus in 3D keeps station selected
      const searchBox = page.getByRole("textbox", { name: "Search Digital Twin locations" });
      await searchBox.fill("Kasipalayam Bridge");
      await page.getByText("Noyyal River at Kasipalayam Bridge").first().click();
      await page.waitForTimeout(1100);

      const canvas = page.locator("canvas").first();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      let selectedRealStation = false;
      for (let dx = -45; dx <= 45 && !selectedRealStation; dx += 15) {
        for (let dy = -45; dy <= 45 && !selectedRealStation; dy += 15) {
          const px = box!.x + box!.width * 0.5 + dx;
          const py = box!.y + box!.height * 0.5 + dy;
          await page.mouse.move(px, py);
          await page.waitForTimeout(25);
          if ((await page.getByText(/TNPCB Station Metadata/i).count()) > 0) {
            await page.mouse.click(px, py);
            await page.waitForTimeout(180);
            if ((await inspector.count()) > 0 && (await inspector.innerText()).includes("tnpcb_noyyal_002")) {
              selectedRealStation = true;
              await expect(inspector.getByRole("button", { name: /Trace Pollution/i })).toHaveCount(0);
              await inspector.getByRole("button", { name: /Focus in 3D/i }).click();
              await expect(inspector).toContainText(/tnpcb_noyyal_002/);
              await expect(page.getByText("TRACE POLLUTION", { exact: true })).toHaveCount(0);
              await page.getByRole("button", { name: "Close Inspector" }).click();
            }
          }
        }
      }
      expect(selectedRealStation).toBe(true);

      expect(apiErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("11. Verifies Phase 3A.4.4A canvas CSS, drawing-buffer, DPR, camera aspect, raycasting, and orbit sync across 1366x768 -> 390x844 -> 768x1024 -> 1920x1080", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors, apiErrors } = session;
      const closeLayerBtn = page.getByRole("button", { name: "Close Layer Panel" });
      if (await closeLayerBtn.count()) {
        await closeLayerBtn.click();
      }

      const viewports = [
        { label: "1366x768", width: 1366, height: 768 },
        { label: "390x844", width: 390, height: 844 },
        { label: "768x1024", width: 768, height: 1024 },
        { label: "1920x1080", width: 1920, height: 1080 },
      ];

      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(450);

        const snap = await page.evaluate(() => {
          const canvases = Array.from(document.querySelectorAll("canvas"));
          const canvas = canvases[0] as HTMLCanvasElement | undefined;
          const parent = canvas?.parentElement;
          const cRect = canvas?.getBoundingClientRect();
          const pRect = parent?.getBoundingClientRect();
          return {
            canvasCount: canvases.length,
            bufferWidth: canvas?.width ?? 0,
            bufferHeight: canvas?.height ?? 0,
            cssWidth: cRect ? cRect.width : 0,
            cssHeight: cRect ? cRect.height : 0,
            parentWidth: pRect ? pRect.width : 0,
            parentHeight: pRect ? pRect.height : 0,
            effectivePixelRatio: Number(canvas?.dataset?.pixelRatio ?? "0"),
            cameraAspect: Number(canvas?.dataset?.cameraAspect ?? "0"),
            rawDpr: window.devicePixelRatio || 1,
          };
        });

        expect(snap.canvasCount).toBe(1);
        expect(Math.abs(snap.cssWidth - snap.parentWidth)).toBeLessThanOrEqual(1);
        expect(Math.abs(snap.cssHeight - snap.parentHeight)).toBeLessThanOrEqual(1);
        expect(snap.cssWidth).toBeLessThanOrEqual(vp.width + 1);
        expect(snap.cssHeight).toBeLessThanOrEqual(vp.height + 1);

        const expectedMaxDpr = vp.width < 768 ? 1.5 : 2;
        expect(snap.effectivePixelRatio).toBeGreaterThan(0);
        expect(snap.effectivePixelRatio).toBeLessThanOrEqual(expectedMaxDpr);
        expect(Math.abs(snap.bufferWidth - Math.round(snap.cssWidth * snap.effectivePixelRatio))).toBeLessThanOrEqual(2);
        expect(Math.abs(snap.bufferHeight - Math.round(snap.cssHeight * snap.effectivePixelRatio))).toBeLessThanOrEqual(2);

        const actualAspect = snap.cssWidth / snap.cssHeight;
        expect(Math.abs(snap.cameraAspect - actualAspect)).toBeLessThan(0.01);

        // Verify orbit drag & click selection remain functional at each resized viewport
        const canvas = page.locator("canvas").first();
        const box = await canvas.boundingBox();
        expect(box).not.toBeNull();
        const cx = box!.x + box!.width * 0.5;
        const cy = box!.y + box!.height * 0.52;
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx + 32, cy - 16, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(180);

        await page.mouse.click(cx, cy);
        await page.waitForTimeout(200);
        const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
        await expect(inspector).toBeVisible();
        await page.getByRole("button", { name: "Close Inspector" }).click();
        await expect(inspector).toHaveCount(0);

        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `terrain-qa-resize-${vp.label}.png`),
          fullPage: false,
        });
      }

      const telemetry = await readTelemetry(page);
      expect(telemetry.canvasCount).toBe(1);
      expect(telemetry.webglContextCreations).toBe(1);
      expect(telemetry.activeRafCount).toBe(1);
      expect(telemetry.observerCreated).toBe(1);
      expect(apiErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("12. Verifies Phase 3A.4.4B responsive layout across 390x844, 768x1024, 1366x768, and 1920x1080 without overlaps, offscreen panels, or horizontal overflow", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser);
    try {
      const { page, consoleErrors, pageErrors, apiErrors } = session;

      const viewports = [
        { label: "390x844", width: 390, height: 844 },
        { label: "768x1024", width: 768, height: 1024 },
        { label: "1366x768", width: 1366, height: 768 },
        { label: "1920x1080", width: 1920, height: 1080 },
      ];

      const assertInsideViewport = (
        rect: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null,
        vpW: number,
        vpH: number,
        name: string,
      ) => {
        expect(rect, `${name} should be visible`).not.toBeNull();
        expect(rect!.left, `${name} left clipped`).toBeGreaterThanOrEqual(-1);
        expect(rect!.top, `${name} top clipped`).toBeGreaterThanOrEqual(-1);
        expect(rect!.right, `${name} right off-screen`).toBeLessThanOrEqual(vpW + 2);
        expect(rect!.bottom, `${name} bottom off-screen`).toBeLessThanOrEqual(vpH + 2);
      };

      const overlaps = (
        a: { left: number; top: number; right: number; bottom: number } | null,
        b: { left: number; top: number; right: number; bottom: number } | null,
      ) => {
        if (!a || !b) return false;
        return !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      };

      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(350);

        // Close Layer Panel so base map overlays (legend, minimap, scale bar, camera presets) can be verified cleanly
        const closeLayerBtn = page.getByRole("button", { name: "Close Layer Panel" });
        if (await closeLayerBtn.count()) {
          await closeLayerBtn.click();
          await page.waitForTimeout(150);
        }

        const baseMetrics = await page.evaluate(() => {
          const rectOf = (el: Element | null) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) return null;
            return {
              left: r.left,
              top: r.top,
              right: r.right,
              bottom: r.bottom,
              width: r.width,
              height: r.height,
            };
          };
          const canvas = document.querySelector("canvas");
          const cParent = canvas?.parentElement ?? null;
          return {
            docOverflowX: document.documentElement.scrollWidth - window.innerWidth,
            header: rectOf(document.querySelector(".dt-header")),
            toolbar: rectOf(document.querySelector('[role="toolbar"]')),
            legend: rectOf(document.querySelector(".dt-legend")),
            minimap: rectOf(document.querySelector(".dt-minimap")),
            scaleBox: rectOf(document.querySelector(".dt-scale-box")),
            canvasRect: rectOf(canvas),
            canvasParentRect: rectOf(cParent),
            toolbarButtonsOut: Array.from(document.querySelectorAll('[role="toolbar"] button, [role="toolbar"] a, [role="toolbar"] select'))
              .filter((el) => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && (r.right > window.innerWidth + 2 || r.left < -2);
              })
              .map((el) => (el as HTMLElement).innerText.trim()),
          };
        });

        expect(baseMetrics.docOverflowX, `Unexpected horizontal scroll at ${vp.label}`).toBeLessThanOrEqual(1);
        expect(baseMetrics.toolbarButtonsOut, `Toolbar controls clipped at ${vp.label}`).toEqual([]);
        assertInsideViewport(baseMetrics.header, vp.width, vp.height, `header@${vp.label}`);
        assertInsideViewport(baseMetrics.toolbar, vp.width, vp.height, `toolbar@${vp.label}`);
        assertInsideViewport(baseMetrics.legend, vp.width, vp.height, `legend@${vp.label}`);
        assertInsideViewport(baseMetrics.minimap, vp.width, vp.height, `minimap@${vp.label}`);
        assertInsideViewport(baseMetrics.scaleBox, vp.width, vp.height, `scaleBox@${vp.label}`);
        expect(overlaps(baseMetrics.header, baseMetrics.toolbar), `header overlaps toolbar@${vp.label}`).toBe(false);
        expect(overlaps(baseMetrics.legend, baseMetrics.scaleBox), `legend overlaps scaleBox@${vp.label}`).toBe(false);
        expect(overlaps(baseMetrics.legend, baseMetrics.minimap), `legend overlaps minimap@${vp.label}`).toBe(false);
        expect(overlaps(baseMetrics.minimap, baseMetrics.scaleBox), `minimap overlaps scaleBox@${vp.label}`).toBe(false);
        expect(Math.abs((baseMetrics.canvasRect?.width ?? 0) - (baseMetrics.canvasParentRect?.width ?? 0))).toBeLessThanOrEqual(1);
        expect(Math.abs((baseMetrics.canvasRect?.height ?? 0) - (baseMetrics.canvasParentRect?.height ?? 0))).toBeLessThanOrEqual(1);

        // Open Scenario Panel & inspect geometry
        await page.getByRole("button", { name: "Scenario", exact: true }).first().click();
        await page.waitForTimeout(200);
        const subpanelScenario = await page.evaluate(() => {
          const el = document.querySelector(".dt-subpanel-scroll");
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        });
        assertInsideViewport(subpanelScenario, vp.width, vp.height, `scenarioPanel@${vp.label}`);

        // Switch to Data Provenance Panel & check bounds
        await page.getByRole("button", { name: "Data Provenance" }).click();
        await page.waitForTimeout(150);
        const subpanelProv = await page.evaluate(() => {
          const el = document.querySelector(".dt-subpanel-scroll");
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        });
        assertInsideViewport(subpanelProv, vp.width, vp.height, `provenancePanel@${vp.label}`);

        if (vp.label === "390x844") {
          await page.getByRole("button", { name: "Scenario Simulator" }).click();
          await page.waitForTimeout(150);
          await page.screenshot({ path: path.join(SCREENSHOT_DIR, "terrain-qa-layout-390x844-scenario.png") });
        }

        // Open Inspector via Trace & verify fit
        if (vp.label === "390x844") {
          await page.getByRole("button", { name: "Close Subpanel" }).click();
        } else {
          await page.getByRole("button", { name: "Close Layer Panel" }).click();
        }
        await page.getByRole("button", { name: "Trace", exact: true }).click();
        await page.waitForTimeout(250);
        const inspectorRect = await page.evaluate(() => {
          const el = document.querySelector('[aria-label="Entity Inspector Panel"]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        });
        assertInsideViewport(inspectorRect, vp.width, vp.height, `inspector@${vp.label}`);

        if (vp.label === "768x1024" || vp.label === "1366x768" || vp.label === "1920x1080") {
          await page.screenshot({ path: path.join(SCREENSHOT_DIR, `terrain-qa-layout-${vp.label}-panels.png`) });
        }

        await page.getByRole("button", { name: "Close Inspector" }).click();
        await page.getByRole("button", { name: "Exit Task Focus Mode (Esc)" }).click();
        await page.waitForTimeout(150);
      }

      // Check Table View at narrow 390x844: contained horizontal scroll without body horizontal overflow
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: "Table", exact: true }).click();
      await page.waitForTimeout(250);
      const tableMetrics = await page.evaluate(() => {
        const scroller = document.querySelector('[data-testid="accessible-table-scroll"]') as HTMLElement | null;
        return {
          docOverflowX: document.documentElement.scrollWidth - window.innerWidth,
          scrollerClientW: scroller?.clientWidth ?? 0,
          scrollerScrollW: scroller?.scrollWidth ?? 0,
        };
      });
      expect(tableMetrics.docOverflowX).toBeLessThanOrEqual(1);
      expect(tableMetrics.scrollerScrollW).toBeGreaterThan(tableMetrics.scrollerClientW);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, "terrain-qa-layout-390x844-table.png") });

      // Return to desktop 3D cleanly
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.getByRole("button", { name: "3D", exact: true }).click();
      await page.waitForTimeout(400);

      expect(apiErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("13. Verifies Phase 3A.4.4C touch tap selection, touch drag/pan/pinch suppression, pointercancel, multi-touch invalidation, and clean recovery", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(
      browser,
      regulatorUser,
      { width: 390, height: 844 },
      { hasTouch: true, isMobile: true },
    );
    try {
      const { page, apiErrors, consoleErrors, pageErrors } = session;
      const canvas = page.locator("canvas").first();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();

      // Dismiss mobile Layer panel so the terrain canvas is fully interactive
      await page.getByRole("button", { name: "Close Layer Panel" }).click();
      await page.waitForTimeout(150);

      // Verify canvas enforces touch-action: none to prevent browser scroll hijacking
      const touchAction = await canvas.evaluate((el) => getComputedStyle(el).touchAction);
      expect(touchAction).toBe("none");

      const parseVec = (raw: string | undefined) => {
        if (!raw) return [0, 0, 0] as const;
        const parts = raw.split(",").map(Number);
        return [parts[0] || 0, parts[1] || 0, parts[2] || 0] as const;
      };
      const dist3 = (a: readonly [number, number, number], b: readonly [number, number, number]) =>
        Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const readCanvasState = () =>
        canvas.evaluate((el) => ({
          selectCount: Number(el.dataset.selectCount || "0"),
          camPos: el.dataset.camPos,
          camTarget: el.dataset.camTarget,
          lastGesture: el.dataset.lastGesture,
        }));

      // Focus known selectable entity (sim_unit_007) via Search
      const searchBox = page.getByRole("textbox", { name: "Search Digital Twin locations" });
      await searchBox.fill("Unit 007");
      await page.getByText("Angeripalayam Processing 007").first().click();
      await page.waitForTimeout(1800);

      // Close auto-opened Inspector if Search opened one (Search only flies camera, verify none open)
      const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
      if ((await inspector.count()) > 0) {
        await page.getByRole("button", { name: "Close Inspector" }).click();
      }

      // 1. Touch tap on selectable entity (probe centered offsets around search focus)
      let tappedEntity = false;
      let entityTapPoint = { x: box!.x + box!.width * 0.5, y: box!.y + box!.height * 0.48 };
      const dxProbe = [0, -14, 14, -28, 28];
      const dyProbe = [-36, -24, -48, -12, -60, 0, 12];
      for (const dy of dyProbe) {
        for (const dx of dxProbe) {
          if (tappedEntity) break;
          const beforeTap = await readCanvasState();
          const px = box!.x + box!.width * 0.5 + dx;
          const py = box!.y + box!.height * 0.5 + dy;
          await page.touchscreen.tap(px, py);
          await page.waitForTimeout(160);
          const afterTap = await readCanvasState();
          expect(afterTap.selectCount).toBeLessThanOrEqual(beforeTap.selectCount + 1);
          if ((await inspector.count()) > 0) {
            const text = await inspector.innerText();
            if (text.includes("Angeripalayam Processing 007")) {
              tappedEntity = true;
              entityTapPoint = { x: px, y: py };
              await page.screenshot({ path: path.join(SCREENSHOT_DIR, "terrain-qa-touch-entity-tap.png") });
              await page.getByRole("button", { name: "Close Inspector" }).click();
              break;
            }
            await page.getByRole("button", { name: "Close Inspector" }).click();
          }
        }
        if (tappedEntity) break;
      }
      expect(tappedEntity).toBe(true);

      // 2. Touch tap on bare terrain -> selects terrain point (never an unrelated unit/station)
      await page.getByRole("button", { name: "City Overview" }).click();
      await page.waitForTimeout(700);
      const beforeTerrainTap = await readCanvasState();
      const barePt = { x: box!.x + box!.width * 0.72, y: box!.y + box!.height * 0.68 };
      await page.touchscreen.tap(barePt.x, barePt.y);
      await page.waitForTimeout(180);
      const afterTerrainTap = await readCanvasState();
      if ((await inspector.count()) > 0) {
        const terrainText = await inspector.innerText();
        expect(terrainText).toMatch(/Copernicus GLO-30 DSM/i);
        expect(terrainText).not.toMatch(/tnpcb_noyyal|sim_unit_/i);
        expect(afterTerrainTap.selectCount).toBe(beforeTerrainTap.selectCount + 1);
        await page.getByRole("button", { name: "Close Inspector" }).click();
      } else {
        expect(afterTerrainTap.selectCount).toBe(beforeTerrainTap.selectCount);
      }

      // Open CDP session for authentic single-touch drag, two-finger pan, pinch-zoom, multi-touch interruption & touchCancel
      const cdp = await session.context.newCDPSession(page);
      const cx = Math.round(box!.x + box!.width * 0.5);
      // Use the unobstructed upper-middle canvas band below mobile .dt-icon-rail and above .dt-legend/.dt-minimap
      const cy = Math.round(box!.y + 108);

      // Verify both multi-touch start points resolve directly to the <canvas> (no HTML overlay intercepting)
      const targetsAreCanvas = await page.evaluate(
        ({ x1, x2, y }) => {
          const el1 = document.elementFromPoint(x1, y);
          const el2 = document.elementFromPoint(x2, y);
          return el1?.tagName === "CANVAS" && el2?.tagName === "CANVAS";
        },
        { x1: cx - 35, x2: cx + 35, y: cy },
      );
      expect(targetsAreCanvas).toBe(true);

      // 3. Touch drag (1-finger orbit) across canvas changes camera orientation WITHOUT selecting an entity
      const beforeOrbit = await readCanvasState();
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: cx, y: cy, id: 1 }],
      });
      for (let i = 1; i <= 8; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: cx + i * 10, y: cy + i * 3, id: 1 }],
        });
        await page.waitForTimeout(16);
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await page.waitForTimeout(300);
      const afterOrbit = await readCanvasState();
      expect(afterOrbit.selectCount).toBe(beforeOrbit.selectCount);
      await expect(inspector).toHaveCount(0);
      expect(dist3(parseVec(beforeOrbit.camPos), parseVec(afterOrbit.camPos))).toBeGreaterThan(0.5);

      // 4a. Two-finger touch pan changes OrbitControls target WITHOUT selecting an entity
      const beforePan = await readCanvasState();
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: cx - 35, y: cy, id: 10 }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { x: cx - 35, y: cy, id: 10 },
          { x: cx + 35, y: cy, id: 11 },
        ],
      });
      for (let i = 1; i <= 8; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [
            { x: cx - 35 + i * 8, y: cy + i * 3, id: 10 },
            { x: cx + 35 + i * 8, y: cy + i * 3, id: 11 },
          ],
        });
        await page.waitForTimeout(20);
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [{ x: cx - 35 + 64, y: cy + 24, id: 10 }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await page.waitForTimeout(350);
      const afterPan = await readCanvasState();
      expect(afterPan.selectCount).toBe(beforePan.selectCount);
      await expect(inspector).toHaveCount(0);
      expect(
        dist3(parseVec(beforePan.camTarget), parseVec(afterPan.camTarget)),
        `2-finger pan camTarget delta (before=${beforePan.camTarget}, after=${afterPan.camTarget}, gesture=${afterPan.lastGesture})`,
      ).toBeGreaterThan(0.2);

      // 4b. Pinch-to-zoom (2-finger spread) changes camera zoom distance WITHOUT triggering selection
      const beforePinch = await readCanvasState();
      const beforePinchDist = dist3(parseVec(beforePinch.camPos), parseVec(beforePinch.camTarget));
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: cx - 25, y: cy, id: 20 }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { x: cx - 25, y: cy, id: 20 },
          { x: cx + 25, y: cy, id: 21 },
        ],
      });
      for (let i = 1; i <= 8; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [
            { x: cx - 25 - i * 10, y: cy, id: 20 },
            { x: cx + 25 + i * 10, y: cy, id: 21 },
          ],
        });
        await page.waitForTimeout(20);
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [{ x: cx - 105, y: cy, id: 20 }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await page.waitForTimeout(350);
      const afterPinch = await readCanvasState();
      const afterPinchDist = dist3(parseVec(afterPinch.camPos), parseVec(afterPinch.camTarget));
      expect(afterPinch.selectCount).toBe(beforePinch.selectCount);
      await expect(inspector).toHaveCount(0);
      expect(
        Math.abs(afterPinchDist - beforePinchDist),
        `2-finger pinch zoom delta (beforeDist=${beforePinchDist.toFixed(2)}, afterDist=${afterPinchDist.toFixed(2)}, gesture=${afterPinch.lastGesture})`,
      ).toBeGreaterThan(0.5);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, "terrain-qa-touch-after-pinch.png") });

      // 5. Pointer cancellation clears pending tap state & next fresh tap selects cleanly
      const beforeCancel = await readCanvasState();
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: Math.round(entityTapPoint.x), y: Math.round(entityTapPoint.y), id: 30 }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchCancel",
        touchPoints: [],
      });
      await page.waitForTimeout(120);
      const afterCancel = await readCanvasState();
      expect(afterCancel.selectCount).toBe(beforeCancel.selectCount);
      await expect(inspector).toHaveCount(0);

      // Fresh tap after cancellation succeeds cleanly
      await page.touchscreen.tap(barePt.x, barePt.y);
      await page.waitForTimeout(180);
      const afterRecoveryTap = await readCanvasState();
      expect(afterRecoveryTap.selectCount).toBe(afterCancel.selectCount + 1);
      await expect(inspector).toBeVisible();
      await page.getByRole("button", { name: "Close Inspector" }).click();

      // 6. Second pointer invalidates first pointer's pending stationary tap (both pointers on canvas)
      const beforeMultiTap = await readCanvasState();
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: cx, y: cy, id: 40 }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { x: cx, y: cy, id: 40 },
          { x: cx + 60, y: cy + 10, id: 41 },
        ],
      });
      // Lift 2nd pointer while 1st stays stationary, then lift 1st pointer cleanly
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [{ x: cx, y: cy, id: 40 }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await page.waitForTimeout(180);
      const afterMultiTap = await readCanvasState();
      expect(afterMultiTap.selectCount).toBe(beforeMultiTap.selectCount);
      await expect(inspector).toHaveCount(0);

      expect(apiErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("14. Verifies Phase 3A.4.4C desktop mouse click, hover, dblclick, orbit/pan drag suppression, and remount listener hygiene", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(browser, regulatorUser, { width: 1366, height: 768 });
    try {
      const { page, apiErrors, consoleErrors, pageErrors } = session;
      const canvas = page.locator("canvas").first();
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();

      await page.getByRole("button", { name: "Close Layer Panel" }).click();
      await page.waitForTimeout(150);

      const parseVec = (raw: string | undefined) => {
        if (!raw) return [0, 0, 0] as const;
        const parts = raw.split(",").map(Number);
        return [parts[0] || 0, parts[1] || 0, parts[2] || 0] as const;
      };
      const dist3 = (a: readonly [number, number, number], b: readonly [number, number, number]) =>
        Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const readCanvasState = () =>
        canvas.evaluate((el) => ({
          selectCount: Number(el.dataset.selectCount || "0"),
          camPos: el.dataset.camPos,
          camTarget: el.dataset.camTarget,
        }));

      const cx = box!.x + box!.width * 0.56;
      const cy = box!.y + box!.height * 0.54;
      const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });

      // 7. Desktop mouse left-click selection selects once & hover/dblclick remain intact
      const beforeClick = await readCanvasState();
      await page.mouse.click(cx, cy);
      await page.waitForTimeout(180);
      const afterClick = await readCanvasState();
      expect(afterClick.selectCount).toBe(beforeClick.selectCount + 1);
      await expect(inspector).toBeVisible();
      await page.getByRole("button", { name: "Close Inspector" }).click();

      // Hover over Kasipalayam Bridge still displays hover tooltip
      const searchBox = page.getByRole("textbox", { name: "Search Digital Twin locations" });
      await searchBox.fill("Kasipalayam Bridge");
      await page.getByText("Noyyal River at Kasipalayam Bridge").first().click();
      await page.waitForTimeout(1500);
      let sawStationHover = false;
      for (let dy = -75; dy <= 45 && !sawStationHover; dy += 12) {
        for (let dx = -48; dx <= 48 && !sawStationHover; dx += 12) {
          await page.mouse.move(box!.x + box!.width * 0.5 + dx, box!.y + box!.height * 0.5 + dy);
          await page.waitForTimeout(25);
          if ((await page.getByTestId("dt-hover-tooltip").filter({ hasText: /TNPCB Station Metadata/i }).count()) > 0) {
            sawStationHover = true;
          }
        }
      }
      expect(sawStationHover).toBe(true);

      // 8a. Desktop left-button orbit drag does NOT trigger accidental selection
      const beforeOrbitDrag = await readCanvasState();
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 80, cy - 35, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(250);
      const afterOrbitDrag = await readCanvasState();
      expect(afterOrbitDrag.selectCount).toBe(beforeOrbitDrag.selectCount);
      await expect(inspector).toHaveCount(0);
      expect(dist3(parseVec(beforeOrbitDrag.camPos), parseVec(afterOrbitDrag.camPos))).toBeGreaterThan(0.5);

      // 8b. Desktop right-button pan drag does NOT trigger selection
      const beforePanDrag = await readCanvasState();
      await page.mouse.move(cx, cy);
      await page.mouse.down({ button: "right" });
      await page.mouse.move(cx - 60, cy + 30, { steps: 6 });
      await page.mouse.up({ button: "right" });
      await page.waitForTimeout(250);
      const afterPanDrag = await readCanvasState();
      expect(afterPanDrag.selectCount).toBe(beforePanDrag.selectCount);
      await expect(inspector).toHaveCount(0);
      expect(dist3(parseVec(beforePanDrag.camTarget), parseVec(afterPanDrag.camTarget))).toBeGreaterThan(0.2);

      // Verify dblclick zooms smoothly without error
      await page.mouse.dblclick(cx, cy);
      await page.waitForTimeout(250);

      // 9. Repeated Table <-> 3D unmount/remount leaves 0 leaked listeners & emits 1 callback per click
      for (const mode of ["3D", "2.5D"] as const) {
        await page.getByRole("button", { name: "Table", exact: true }).click();
        await expect(page.locator("canvas")).toHaveCount(0);
        await page.waitForTimeout(150);

        const tUnmounted = await readTelemetry(page);
        for (const [evt, count] of Object.entries(tUnmounted.activeWindowListeners)) {
          expect(count, `Leaked window listener ${evt} on unmount`).toBe(0);
        }
        for (const [evt, count] of Object.entries(tUnmounted.activeCanvasListeners)) {
          expect(count, `Leaked canvas listener ${evt} on unmount`).toBe(0);
        }

        await page.getByRole("button", { name: mode, exact: true }).click();
        await expect(page.locator("canvas")).toHaveCount(1, { timeout: 15_000 });
        await page.waitForTimeout(350);
      }

      const freshCanvas = page.locator("canvas").first();
      const freshBox = await freshCanvas.boundingBox();
      expect(freshBox).not.toBeNull();
      const beforeRemountClick = await freshCanvas.evaluate((el) => Number(el.dataset.selectCount || "0"));
      await page.mouse.click(freshBox!.x + freshBox!.width * 0.56, freshBox!.y + freshBox!.height * 0.54);
      await page.waitForTimeout(180);
      const afterRemountClick = await freshCanvas.evaluate((el) => Number(el.dataset.selectCount || "0"));
      expect(afterRemountClick).toBe(beforeRemountClick + 1);
      await expect(inspector).toBeVisible();

      expect(apiErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });

  test("14. Verifies Phase 3A.4.5B & 4.5C request deduplication, Escape priority, Inspector view preservation, TRACE cleanup, and toolbar sync", async ({
    browser,
  }) => {
    const session = await openAuthenticatedTerrainPage(
      browser,
      regulatorUser,
      { width: 1366, height: 768 },
    );
    try {
      const { page, apiErrors, consoleErrors, pageErrors } = session;
      let steriRequests = 0;
      let geoRequestsAfterInitial = 0;
      let initialPhaseDone = false;

      page.on("request", (req) => {
        const pathname = new URL(req.url()).pathname;
        if (pathname === "/api/steri" && req.method() === "POST") {
          steriRequests += 1;
        }
        if (initialPhaseDone && pathname.startsWith("/geo/")) {
          geoRequestsAfterInitial += 1;
        }
      });

      await page.waitForTimeout(400);
      initialPhaseDone = true;

      // 1. GeoJSON cache avoids refetching across Table -> 3D view switches
      await page.getByRole("button", { name: "Table", exact: true }).click();
      await expect(page.locator("canvas")).toHaveCount(0);
      await page.getByRole("button", { name: "3D", exact: true }).click();
      await expect(page.locator("canvas")).toHaveCount(1);
      await page.waitForTimeout(300);
      expect(geoRequestsAfterInitial).toBe(0);

      // 2. Escape priority: Search -> Inspector -> TRACE exit, preserving 3D and TABLE views
      await page.getByRole("button", { name: "Trace", exact: true }).click();
      const inspector = page.getByRole("region", { name: "Entity Inspector Panel" });
      await expect(inspector).toBeVisible();
      await expect(page.getByText("TRACE POLLUTION", { exact: true })).toBeVisible();

      // Open Search dropdown while Inspector & TRACE are active
      const searchBox = page.getByRole("textbox", { name: "Search Digital Twin locations" });
      await searchBox.fill("Unit 007");
      await expect(page.getByText("Angeripalayam Processing 007").first()).toBeVisible();

      // 1st Escape: closes ONLY Search dropdown
      await page.keyboard.press("Escape");
      await expect(page.getByText("Simulated Demo Facility").first()).toHaveCount(0);
      await expect(inspector).toBeVisible();

      // 2nd Escape: closes ONLY Inspector while preserving 3D view
      await page.keyboard.press("Escape");
      await expect(inspector).toHaveCount(0);
      await expect(page.getByRole("button", { name: "3D", exact: true })).toHaveClass(/active/);
      await expect(page.locator("canvas")).toHaveCount(1);

      // 3rd Escape: exits TRACE cleanly while still preserving 3D view
      await page.keyboard.press("Escape");
      await expect(page.getByText("TRACE POLLUTION", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "3D", exact: true })).toHaveClass(/active/);

      // Preserves TABLE view on Escape even after TRACE was active
      await page.getByRole("button", { name: "Trace", exact: true }).click();
      await expect(inspector).toBeVisible();
      await page.getByRole("button", { name: "Table", exact: true }).click();
      await expect(page.locator("canvas")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "Table", exact: true })).toHaveClass(/active/);
      await expect(page.locator("canvas")).toHaveCount(0);
      await page.getByRole("button", { name: "3D", exact: true }).click();
      await expect(page.locator("canvas")).toHaveCount(1);

      // 3. Role change & analysis-mode change clean up TRACE completely
      await page.getByRole("button", { name: "Trace", exact: true }).click();
      await expect(page.getByText("TRACE POLLUTION", { exact: true })).toBeVisible();
      await page.getByRole("combobox", { name: "Select User Role View" }).selectOption("CITIZEN");
      await expect(page.getByText("TRACE POLLUTION", { exact: true })).toHaveCount(0);
      await expect(inspector).toHaveCount(0);

      await page.getByRole("button", { name: "Trace", exact: true }).click();
      await expect(page.getByText("TRACE POLLUTION", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: /Groundwater/i }).click();
      await expect(page.getByText("TRACE POLLUTION", { exact: true })).toHaveCount(0);
      await expect(inspector).toHaveCount(0);

      // 4. Toolbar Scenario & Baseline synchronization
      await page.getByRole("button", { name: "Scenario", exact: true }).first().click();
      await expect(page.getByText("STERI RISK TIERS (MODELLED)")).toBeVisible();
      await page.getByRole("button", { name: "Baseline", exact: true }).click();
      await expect(page.getByText("STERI RISK TIERS (MODELLED)")).toHaveCount(0);

      expect(steriRequests).toBeGreaterThanOrEqual(1);
      expect(apiErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await session.context.close();
    }
  });
});
