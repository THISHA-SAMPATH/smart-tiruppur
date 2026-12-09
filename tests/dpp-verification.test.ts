import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { afterEach, before, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DppResponse, LedgerUnit, VerificationOutcome } from "../lib/types";

type ApiModule = typeof import("../lib/api");
type FallbackModule = typeof import("../lib/ledger/fallback-units");
type VerifyStateModule = typeof import("../lib/verify-state");
type CertificateModalModule = typeof import("../components/DppCertificateModal");
type OutcomeBannerModule = typeof import("../components/VerifyOutcomeBanner");
type DetailsPanelModule = typeof import("../components/DppDetailsPanel");
type EvidenceSummaryModule = typeof import("../components/DppEvidenceSummary");
type DppComplianceSummaryModule = typeof import("../components/DppComplianceSummary");
type LedgerProxyModule = typeof import("../lib/ledger-proxy");

let getVerify: ApiModule["getVerify"];
let getUnitDpp: ApiModule["getUnitDpp"];
let FALLBACK_UNITS: FallbackModule["FALLBACK_UNITS"];
let getFallbackUnitDpp: FallbackModule["getFallbackUnitDpp"];
let validateAndAdaptDpp: LedgerProxyModule["validateAndAdaptDpp"];
let executeVerificationAttempt: VerifyStateModule["executeVerificationAttempt"];
let createVerificationCoordinator: VerifyStateModule["createVerificationCoordinator"];
let DppCertificateModal: CertificateModalModule["default"];
let VerifyOutcomeBanner: OutcomeBannerModule["default"];
let DppDetailsPanel: DetailsPanelModule["default"];
let DppEvidenceSummary: EvidenceSummaryModule["default"];
let DppComplianceSummary: DppComplianceSummaryModule["default"];

function mockJsonResponse(body: unknown, status = 200, statusText = "OK"): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });
}

function installFakeWindowLocalStorage(initial: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(initial));
  const localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  (globalThis as unknown as { window?: { localStorage: typeof localStorage } }).window = {
    localStorage,
  };
  return store;
}

describe("DPP Verification Fail-Closed Security", () => {
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;
  const originalFetch = globalThis.fetch;

  before(async () => {
    const projectRoot = path.resolve(__dirname, "..");
    const moduleInternals = Module as unknown as {
      _resolveFilename: (
        request: string,
        parent: unknown,
        isMain: boolean,
        options: unknown,
      ) => string;
    };
    const originalResolve = moduleInternals._resolveFilename;
    moduleInternals._resolveFilename = function (request, parent, isMain, options) {
      if (request.startsWith("@/")) {
        const mapped = path.join(projectRoot, request.slice(2));
        return originalResolve.call(this, mapped, parent, isMain, options);
      }
      return originalResolve.call(this, request, parent, isMain, options);
    };

    ({ getVerify, getUnitDpp } = await import("../lib/api"));
    ({ FALLBACK_UNITS, getFallbackUnitDpp } = await import("../lib/ledger/fallback-units"));
    ({ validateAndAdaptDpp } = await import("../lib/ledger-proxy"));
    ({ executeVerificationAttempt, createVerificationCoordinator } = await import(
      "../lib/verify-state"
    ));
    ({ default: DppCertificateModal } = await import("../components/DppCertificateModal"));
    ({ default: VerifyOutcomeBanner } = await import("../components/VerifyOutcomeBanner"));
    ({ default: DppDetailsPanel } = await import("../components/DppDetailsPanel"));
    ({ default: DppEvidenceSummary } = await import("../components/DppEvidenceSummary"));
    ({ default: DppComplianceSummary } = await import("../components/DppComplianceSummary"));
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = originalWindow;
    }
  });

  it("1. Live HTTP 200 with valid: true returns VERIFIED", async () => {
    const outcome = await getVerify("vrf_unit_002_real", {
      fetchFn: async () =>
        mockJsonResponse({
          verification_id: "vrf_unit_002_real",
          unit_id: "unit_002",
          valid: true,
          issue_date: "2026-11-01T10:00:00.000Z",
          compliance_status: "Compliant",
        }),
    });

    assert.equal(outcome.status, "VERIFIED");
    assert.equal(outcome.httpStatus, 200);
    assert.equal(outcome.error, null);
    assert.equal(outcome.data?.valid, true);
    assert.equal(outcome.data?.unit_id, "unit_002");

    const offsetDateOutcome = await getVerify("vrf_offset_date", {
      fetchFn: async () =>
        mockJsonResponse({
          verification_id: "vrf_offset_date",
          unit_id: "unit_002",
          valid: true,
          issue_date: "2026-12-08T15:45:30+05:30",
          compliance_status: "Compliant",
        }),
    });
    assert.equal(offsetDateOutcome.status, "VERIFIED");
    assert.equal(offsetDateOutcome.data?.issue_date, "2026-12-08T15:45:30+05:30");

    const html = renderToStaticMarkup(React.createElement(VerifyOutcomeBanner, { outcome }));
    assert.match(html, /data-verify-status="VERIFIED"/);
    assert.match(html, /Valid DPP Passport/);
    assert.doesNotMatch(html, /Cryptographic Ledger Verified/);
  });

  it("2. Live HTTP 200 with valid: false returns INVALID", async () => {
    const outcome = await getVerify("vrf_revoked_123", {
      fetchFn: async () =>
        mockJsonResponse({
          verification_id: "vrf_revoked_123",
          unit_id: "unit_003",
          valid: false,
          issue_date: "2026-10-01T10:00:00.000Z",
          compliance_status: "Revoked",
        }),
    });

    assert.equal(outcome.status, "INVALID");
    assert.equal(outcome.httpStatus, 200);
    assert.equal(outcome.data?.valid, false);

    const html = renderToStaticMarkup(React.createElement(VerifyOutcomeBanner, { outcome }));
    assert.match(html, /data-verify-status="INVALID"/);
    assert.match(html, /Not Valid \/ Unverified/);
    assert.doesNotMatch(html, /Valid DPP Passport/);
    assert.doesNotMatch(html, /Cryptographic Ledger Verified/);
  });

  it("3. Authoritative HTTP 404 returns INVALID", async () => {
    const outcome = await getVerify("vrf_missing_passport", {
      fetchFn: async () => mockJsonResponse({ detail: "Not found" }, 404, "Not Found"),
    });

    assert.equal(outcome.status, "INVALID");
    assert.equal(outcome.httpStatus, 404);
    assert.equal(outcome.data, null);
    assert.match(outcome.error ?? "", /404/);
  });

  it("4. HTTP 503 and non-404 service rejections return UNVERIFIABLE", async () => {
    const outcome503 = await getVerify("vrf_unit_001_8a9f", {
      fetchFn: async () => mockJsonResponse({ detail: "Unavailable" }, 503, "Service Unavailable"),
    });

    assert.equal(outcome503.status, "UNVERIFIABLE");
    assert.equal(outcome503.httpStatus, 503);
    assert.equal(outcome503.data, null);

    const outcome429 = await getVerify("vrf_unit_001_8a9f", {
      fetchFn: async () => mockJsonResponse({ detail: "Rate limited" }, 429, "Too Many Requests"),
    });

    assert.equal(outcome429.status, "UNVERIFIABLE");
    assert.equal(outcome429.httpStatus, 429);
    assert.equal(outcome429.data, null);

    const html = renderToStaticMarkup(
      React.createElement(VerifyOutcomeBanner, { outcome: outcome503 }),
    );
    assert.match(html, /data-verify-status="UNVERIFIABLE"/);
    assert.doesNotMatch(html, /Valid DPP Passport/);
    assert.doesNotMatch(html, /Cryptographic Ledger Verified/);
  });

  it("5. Network failure and timeout return UNVERIFIABLE", async () => {
    const networkFailure = await getVerify("vrf_network_err", {
      fetchFn: async () => {
        throw new TypeError("fetch failed");
      },
    });
    assert.equal(networkFailure.status, "UNVERIFIABLE");
    assert.equal(networkFailure.data, null);
    assert.match(networkFailure.error ?? "", /unavailable/i);
    assert.equal((networkFailure.error ?? "").includes("fetch failed"), false);

    const timedOut = await getVerify("vrf_timeout_err", {
      timeoutMs: 15,
      fetchFn: async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason || new Error("Aborted"));
          });
        }),
    });
    assert.equal(timedOut.status, "UNVERIFIABLE");
    assert.equal(timedOut.data, null);
    assert.match(timedOut.error ?? "", /timed out/i);
  });

  it("6. Pre-existing localStorage valid: true entry cannot override a 404", async () => {
    const passportId = "vrf_cached_then_revoked";
    const store = installFakeWindowLocalStorage({
      [`noyyalsense_cache_verify_${passportId}`]: JSON.stringify({
        data: {
          verification_id: passportId,
          unit_id: "unit_001",
          valid: true,
          issue_date: "2026-01-01T00:00:00.000Z",
          compliance_status: "Compliant",
        },
        fetchedAt: "2026-01-01T00:00:00.000Z",
      }),
      unrelated_setting: "keep-me",
    });

    const outcome = await getVerify(passportId, {
      fetchFn: async () => mockJsonResponse({ detail: "Not found" }, 404, "Not Found"),
    });

    assert.equal(outcome.status, "INVALID");
    assert.equal(outcome.data, null);
    assert.equal(store.get("unrelated_setting"), "keep-me");
  });

  it("7. Pre-existing localStorage valid: true entry cannot override an outage", async () => {
    const passportId = "vrf_cached_then_offline";
    const store = installFakeWindowLocalStorage({
      [`noyyalsense_cache_verify_${passportId}`]: JSON.stringify({
        data: {
          verification_id: passportId,
          unit_id: "unit_001",
          valid: true,
          issue_date: "2026-01-01T00:00:00.000Z",
          compliance_status: "Compliant",
        },
        fetchedAt: "2026-01-01T00:00:00.000Z",
      }),
      unrelated_setting: "keep-me",
    });

    const outcome = await getVerify(passportId, {
      fetchFn: async () => {
        throw new Error("ECONNREFUSED");
      },
    });

    assert.equal(outcome.status, "UNVERIFIABLE");
    assert.equal(outcome.data, null);
    assert.equal(store.get("unrelated_setting"), "keep-me");
  });

  it("8. Unknown arbitrary passport IDs never become valid or default to unit_001", async () => {
    const arbitraryId = "arbitrary_forged_passport_9999";

    const on404 = await getVerify(arbitraryId, {
      fetchFn: async () => mockJsonResponse({}, 404, "Not Found"),
    });
    assert.notEqual(on404.status, "VERIFIED");
    assert.equal(on404.data, null);

    const onOutage = await getVerify(arbitraryId, {
      fetchFn: async () => {
        throw new Error("Offline");
      },
    });
    assert.equal(onOutage.status, "UNVERIFIABLE");
    assert.equal(onOutage.data, null);
  });

  it("9. Malformed or incomplete live responses cannot become VERIFIED", async () => {
    const malformedBodies: unknown[] = [
      {},
      { valid: "true", verification_id: "vrf_x", unit_id: "unit_001" },
      { valid: true, verification_id: "", unit_id: "unit_001", issue_date: "2026-11-01", compliance_status: "OK" },
      { valid: true, verification_id: "vrf_x", unit_id: "", issue_date: "2026-11-01", compliance_status: "OK" },
      { valid: true, verification_id: "vrf_x", unit_id: "unit_001", issue_date: "not-a-date", compliance_status: "OK" },
      { valid: true, verification_id: "vrf_malformed", unit_id: "unit_001", issue_date: "2026-02-31T12:00:00Z", compliance_status: "OK" },
      { valid: true, verification_id: "vrf_bad_offset", unit_id: "unit_001", issue_date: "2026-11-01T00:00:00+14:01", compliance_status: "OK" },
      { valid: true, verification_id: "vrf_x", unit_id: "unit_001", issue_date: "2026-11-01", compliance_status: "" },
    ];

    for (const payload of malformedBodies) {
      const outcome = await getVerify("vrf_malformed", {
        fetchFn: async () => mockJsonResponse(payload, 200, "OK"),
      });
      assert.equal(outcome.status, "UNVERIFIABLE");
      assert.equal(outcome.data, null);
    }

    const badJsonOutcome = await getVerify("vrf_bad_json", {
      fetchFn: async () => new Response("<html>502</html>", { status: 200, statusText: "OK" }),
    });
    assert.equal(badJsonOutcome.status, "UNVERIFIABLE");
    assert.equal(badJsonOutcome.data, null);
  });

  it("10. A second verification attempt clears the previous result immediately and replaces it", async () => {
    const state: { current: VerificationOutcome | null } = { current: null };
    const statesObserved: Array<VerificationOutcome | null> = [];

    await executeVerificationAttempt("vrf_first_valid", {
      onReset: () => {
        state.current = null;
        statesObserved.push(state.current);
      },
      onComplete: (outcome) => {
        state.current = outcome;
        statesObserved.push(state.current);
      },
      verifyFn: (id) =>
        getVerify(id, {
          fetchFn: async () =>
            mockJsonResponse({
              verification_id: id,
              unit_id: "unit_001",
              valid: true,
              issue_date: "2026-11-01T00:00:00.000Z",
              compliance_status: "Compliant",
            }),
        }),
    });

    assert.equal(state.current?.status, "VERIFIED");

    let resetBeforeSecondResolve = false;
    await executeVerificationAttempt("vrf_second_invalid", {
      onReset: () => {
        state.current = null;
        statesObserved.push(state.current);
      },
      onComplete: (outcome) => {
        state.current = outcome;
        statesObserved.push(state.current);
      },
      verifyFn: async (id) => {
        resetBeforeSecondResolve = state.current === null;
        return getVerify(id, {
          fetchFn: async () => mockJsonResponse({}, 404, "Not Found"),
        });
      },
    });

    assert.equal(resetBeforeSecondResolve, true);
    assert.equal(state.current?.status, "INVALID");
    assert.equal(statesObserved[2], null);
  });

  it("11. Fallback DPP certificate cannot claim cryptographic or passport verification", () => {
    const unit: LedgerUnit = FALLBACK_UNITS[0];
    const fallbackDpp: DppResponse = getFallbackUnitDpp(unit.unit_id);

    const htmlFallback = renderToStaticMarkup(
      React.createElement(DppCertificateModal, {
        isOpen: true,
        onClose: () => {},
        unit,
        dpp: fallbackDpp,
      }),
    );

    assert.doesNotMatch(htmlFallback, /VERIFIED DPP PASSPORT/);
    assert.doesNotMatch(htmlFallback, /Ledger Chain SHA-256 Verified/);
    assert.doesNotMatch(htmlFallback, /APPROVED/);
    assert.match(htmlFallback, /OFFLINE PREVIEW/);
    assert.match(htmlFallback, /Offline \/ Fallback Preview/);
    assert.match(htmlFallback, /Noyyal River Baseline Status: <strong>UNAVAILABLE<\/strong>/);
    assert.doesNotMatch(htmlFallback, /Noyyal River Baseline Status: <strong>PASS<\/strong>/);

    const liveCatalogOnlyDpp: DppResponse = { ...fallbackDpp, is_fallback: false };
    const htmlCatalogPreview = renderToStaticMarkup(
      React.createElement(DppCertificateModal, {
        isOpen: true,
        onClose: () => {},
        unit,
        dpp: liveCatalogOnlyDpp,
        isFallback: false,
        isVerified: false,
      }),
    );

    assert.doesNotMatch(htmlCatalogPreview, /VERIFIED DPP PASSPORT/);
    assert.doesNotMatch(htmlCatalogPreview, /Ledger Chain SHA-256 Verified/);
    assert.match(htmlCatalogPreview, /CATALOG PREVIEW — NOT INDIVIDUALLY VERIFIED/);
  });

  it("offline DPP fallback renders environmental evidence as unavailable while preserving valid online evidence", async () => {
    globalThis.fetch = (async () =>
      mockJsonResponse({ error: "Ledger service unavailable" }, 503, "Service Unavailable")) as typeof fetch;

    const fallbackResult = await getUnitDpp("unit_001");
    assert.equal(fallbackResult.stale, true);
    assert.equal(fallbackResult.data?.is_fallback, true);
    assert.equal(fallbackResult.data?.recent_environmental_evidence.status, "UNAVAILABLE");
    assert.equal(fallbackResult.data?.recent_environmental_evidence.confidence, null);
    assert.equal(fallbackResult.data?.unit_profile.compliance_status, "Unavailable");
    assert.match(fallbackResult.data?.compliance_summary ?? "", /compliance status unavailable/i);
    assert.doesNotMatch(fallbackResult.data?.compliance_summary ?? "", /Compliant/);

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(DppEvidenceSummary, { dpp: fallbackResult.data! }),
    );
    assert.match(fallbackHtml, /Offline preview — unverified/);
    assert.match(fallbackHtml, /Environmental Evidence:[\s\S]*Unavailable/);
    assert.doesNotMatch(fallbackHtml, /Environmental Evidence:[\s\S]*PASS/);
    assert.doesNotMatch(fallbackHtml, /94%|Confidence\s+\d+%/);
    const fallbackComplianceHtml = renderToStaticMarkup(
      React.createElement(DppComplianceSummary, { dpp: fallbackResult.data!, stale: fallbackResult.stale }),
    );
    assert.match(fallbackComplianceHtml, /Compliance status unavailable in this offline preview/);
    assert.doesNotMatch(fallbackComplianceHtml, /Compliant/);

    const onlineDpp = validateAndAdaptDpp(
      {
        unit_id: "unit_001",
        unit_profile: FALLBACK_UNITS[0],
        compliance_summary: "Online DPP response",
        reuse_and_energy: { reuse_percentage: 96.5, renewable_energy_percentage: 82 },
        recent_environmental_evidence: {
          status: "PASS",
          last_event_id: "evt_001",
          confidence: 0.82,
        },
        issue_date: "2026-12-01T00:00:00.000Z",
        verification_id: "vrf_online_001",
        qr_url: "/units/unit_001/qr",
      },
      "unit_001",
    );
    assert.ok(onlineDpp);
    const onlineComplianceHtml = renderToStaticMarkup(
      React.createElement(DppComplianceSummary, { dpp: onlineDpp, stale: false }),
    );
    assert.match(onlineComplianceHtml, /Online DPP response/);
    const onlineHtml = renderToStaticMarkup(
      React.createElement(DppEvidenceSummary, { dpp: onlineDpp }),
    );
    assert.match(onlineHtml, /Environmental Evidence:[\s\S]*PASS/);
    assert.match(onlineHtml, /Confidence 82%/);
    assert.doesNotMatch(onlineHtml, /Offline preview — unverified/);
  });

  it("12. Requested ID vs returned verification_id mismatch returns UNVERIFIABLE, while trimmed case-normalized match returns VERIFIED", async () => {
    const mismatchOutcome = await getVerify("vrf_requested_123", {
      fetchFn: async () =>
        mockJsonResponse({
          verification_id: "vrf_other_passport_999",
          unit_id: "unit_001",
          valid: true,
          issue_date: "2026-11-01T10:00:00.000Z",
          compliance_status: "Compliant",
        }),
    });

    assert.equal(mismatchOutcome.status, "UNVERIFIABLE");
    assert.equal(mismatchOutcome.data, null);
    assert.match(mismatchOutcome.error ?? "", /did not match/i);

    const caseTrimOutcome = await getVerify("  VRF_Unit_002_Real  ", {
      fetchFn: async () =>
        mockJsonResponse({
          verification_id: " vrf_unit_002_real ",
          unit_id: "unit_002",
          valid: true,
          issue_date: "2026-11-01T10:00:00.000Z",
          compliance_status: "Compliant",
        }),
    });

    assert.equal(caseTrimOutcome.status, "VERIFIED");
    assert.equal(caseTrimOutcome.verification_id, "vrf_unit_002_real");
    assert.equal(caseTrimOutcome.data?.unit_id, "unit_002");
  });

  it("13. Empty or whitespace-only passport ID is rejected as INVALID without calling fetch", async () => {
    let fetchCalls = 0;
    const countingFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return mockJsonResponse({});
    };

    const emptyOutcome = await getVerify("", { fetchFn: countingFetch });
    assert.equal(emptyOutcome.status, "INVALID");
    assert.equal(emptyOutcome.data, null);
    assert.equal(fetchCalls, 0);

    const whitespaceOutcome = await getVerify("   \t\n  ", { fetchFn: countingFetch });
    assert.equal(whitespaceOutcome.status, "INVALID");
    assert.equal(whitespaceOutcome.data, null);
    assert.equal(fetchCalls, 0);
  });

  it("14. Concurrent overlapping requests: slow VERIFIED first + fast INVALID second keeps INVALID", async () => {
    const coordinator = createVerificationCoordinator();
    const visibleState: {
      outcome: VerificationOutcome | null;
      completedIds: string[];
      slowAborted: boolean;
    } = {
      outcome: null,
      completedIds: [],
      slowAborted: false,
    };

    let releaseSlowFetch!: () => void;
    const slowFetchGate = new Promise<void>((resolve) => {
      releaseSlowFetch = resolve;
    });

    const slowPromise = coordinator.run("vrf_slow_verified", {
      onReset: () => {
        visibleState.outcome = null;
      },
      onComplete: (outcome) => {
        visibleState.outcome = outcome;
        visibleState.completedIds.push(outcome.verification_id);
      },
      verifyFn: (id, opts) =>
        getVerify(id, {
          signal: opts?.signal,
          fetchFn: async (_url, init) => {
            init?.signal?.addEventListener("abort", () => {
              visibleState.slowAborted = true;
            });
            await slowFetchGate;
            return mockJsonResponse({
              verification_id: "vrf_slow_verified",
              unit_id: "unit_001",
              valid: true,
              issue_date: "2026-11-01T10:00:00.000Z",
              compliance_status: "Compliant",
            });
          },
        }),
    });

    const fastPromise = coordinator.run("vrf_fast_invalid", {
      onReset: () => {
        visibleState.outcome = null;
      },
      onComplete: (outcome) => {
        visibleState.outcome = outcome;
        visibleState.completedIds.push(outcome.verification_id);
      },
      verifyFn: (id, opts) =>
        getVerify(id, {
          signal: opts?.signal,
          fetchFn: async () => mockJsonResponse({ detail: "Not found" }, 404, "Not Found"),
        }),
    });

    const fastResult = await fastPromise;
    assert.equal(fastResult?.status, "INVALID");
    assert.equal(visibleState.outcome?.status, "INVALID");
    assert.equal(visibleState.outcome?.verification_id, "vrf_fast_invalid");
    assert.equal(visibleState.slowAborted, true);

    // Even when the slow fetch later resolves with valid: true, it is ignored.
    releaseSlowFetch();
    const slowResult = await slowPromise;
    assert.equal(slowResult, null);
    assert.equal(visibleState.outcome?.status, "INVALID");
    assert.equal(visibleState.outcome?.verification_id, "vrf_fast_invalid");
    assert.deepEqual(visibleState.completedIds, ["vrf_fast_invalid"]);
  });

  it("15. Stale verification request cannot update selected unit or DPP state", async () => {
    const coordinator = createVerificationCoordinator();
    const uiState: {
      outcome: VerificationOutcome | null;
      selectedUnitId: string | null;
      dppUnitId: string | null;
    } = {
      outcome: null,
      selectedUnitId: null,
      dppUnitId: null,
    };

    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });

    const runVerificationIntoUi = (id: string, verifyImpl: typeof getVerify) =>
      coordinator
        .run(id, {
          onReset: () => {
            uiState.outcome = null;
            uiState.selectedUnitId = null;
            uiState.dppUnitId = null;
          },
          onComplete: (res) => {
            uiState.outcome = res;
          },
          verifyFn: verifyImpl,
        })
        .then((res) => {
          if (res && res.status === "VERIFIED" && res.data) {
            uiState.selectedUnitId = res.data.unit_id;
            uiState.dppUnitId = res.data.unit_id;
          }
          return res;
        });

    const slowTask = runVerificationIntoUi("vrf_slow_unit_001", (id, opts) =>
      getVerify(id, {
        signal: opts?.signal,
        fetchFn: async () => {
          await slowGate;
          return mockJsonResponse({
            verification_id: "vrf_slow_unit_001",
            unit_id: "unit_001",
            valid: true,
            issue_date: "2026-11-01T10:00:00.000Z",
            compliance_status: "Compliant",
          });
        },
      }),
    );

    const fastTask = runVerificationIntoUi("vrf_fast_404", (id, opts) =>
      getVerify(id, {
        signal: opts?.signal,
        fetchFn: async () => mockJsonResponse({}, 404, "Not Found"),
      }),
    );

    await fastTask;
    assert.equal(uiState.outcome?.status, "INVALID");
    assert.equal(uiState.selectedUnitId, null);
    assert.equal(uiState.dppUnitId, null);

    releaseSlow();
    await slowTask;
    assert.equal(uiState.outcome?.status, "INVALID");
    assert.equal(uiState.selectedUnitId, null);
    assert.equal(uiState.dppUnitId, null);
  });

  it("16. Old certificate modal, selected unit, and DPP are closed/cleared on a new verification attempt", async () => {
    const coordinator = createVerificationCoordinator();
    const uiState: {
      outcome: VerificationOutcome | null;
      selected: LedgerUnit | null;
      dpp: DppResponse | null;
      isCertOpen: boolean;
    } = {
      outcome: null,
      selected: FALLBACK_UNITS[0],
      dpp: getFallbackUnitDpp("unit_001"),
      isCertOpen: true,
    };

    let sawClosedAndClearedWhileInFlight = false;
    await coordinator.run("vrf_new_invalid", {
      onReset: () => {
        uiState.isCertOpen = false;
        uiState.outcome = null;
        uiState.selected = null;
        uiState.dpp = null;
      },
      onComplete: (res) => {
        uiState.outcome = res;
      },
      verifyFn: async (id, opts) => {
        sawClosedAndClearedWhileInFlight =
          uiState.isCertOpen === false && uiState.selected === null && uiState.dpp === null;
        return getVerify(id, {
          signal: opts?.signal,
          fetchFn: async () => mockJsonResponse({}, 404, "Not Found"),
        });
      },
    });

    assert.equal(sawClosedAndClearedWhileInFlight, true);
    assert.equal(uiState.isCertOpen, false);
    assert.equal(uiState.selected, null);
    assert.equal(uiState.dpp, null);
    assert.equal(uiState.outcome?.status, "INVALID");
  });

  it("17. Fallback DPP details panel does not display unsupported certification or approval claims", () => {
    const unit: LedgerUnit = FALLBACK_UNITS[0];
    const fallbackDpp: DppResponse = {
      ...getFallbackUnitDpp(unit.unit_id),
      compliance_summary: "Compliance: Compliant. This legacy fallback claim is unverified.",
    };

    const html = renderToStaticMarkup(
      React.createElement(DppDetailsPanel, {
        selected: unit,
        dpp: fallbackDpp,
        isFallbackDpp: true,
        isLiveVerifiedForSelected: false,
        onOpenCertificate: () => {},
        labels: {
          exportPdfBtn: "Export PDF Certificate",
          hashLabel: "Passport Verification Hash",
          issueDateLabel: "Issue Date",
          esgTitle: "ESG & Chemical Compliance",
          carbonFootprint: "Carbon Footprint",
          waterRecycling: "ZLD Water Recycling",
          renewableEnergy: "Renewable Energy Mix",
          chemicalCompliance: "Chemical & REACH Compliance",
          lifecycleTitle: "Garment Supply Chain & Environmental Lifecycle",
          stage1: "Yarn Sourcing",
          stage2: "ZLD Dyeing",
          stage3: "Water Quality",
          stage4: "Hash Minting",
          stage5: "EU Export Clearance",
        },
      }),
    );

    assert.doesNotMatch(html, /REACH Certified/);
    assert.doesNotMatch(html, /Heavy Metal Free/);
    assert.doesNotMatch(html, /Stage 2 — Verified/);
    assert.doesNotMatch(html, /Stage 3 — Passed/);
    assert.doesNotMatch(html, /Stage 5 — Ready/);
    assert.doesNotMatch(html, /active for customs clearance/);
    assert.doesNotMatch(html, /EU Category A/);
    assert.doesNotMatch(html, /DPP ACTIVE/);
    assert.match(html, /ILLUSTRATIVE DEMO DATA/);
    assert.match(html, /Illustrative Demo Data/);
    assert.match(html, /Preview Offline Certificate/);
    assert.match(html, /Illustrative baseline status: UNAVAILABLE/);
    assert.doesNotMatch(html, /Illustrative baseline status: PASS/);
    assert.match(html, /Compliance status unavailable in this offline preview/);
    assert.doesNotMatch(html, /Compliance: Compliant/);
  });

  it("18. Fallback PDF/export modal contains no unsupported ZLD, EU Category A, or Green Ledger issuance claims", () => {
    const unit: LedgerUnit = FALLBACK_UNITS[0];
    const fallbackDpp: DppResponse = {
      ...getFallbackUnitDpp(unit.unit_id),
      compliance_summary: "Compliance: Compliant. This legacy fallback claim is unverified.",
    };

    const html = renderToStaticMarkup(
      React.createElement(DppCertificateModal, {
        isOpen: true,
        onClose: () => {},
        unit,
        dpp: fallbackDpp,
        isFallback: true,
        isVerified: false,
      }),
    );

    assert.doesNotMatch(html, /VERIFIED DPP PASSPORT/);
    assert.doesNotMatch(html, /Zero Liquid Discharge Certified/);
    assert.doesNotMatch(html, /EU Category A Baseline/);
    assert.doesNotMatch(html, /ISSUED UNDER NOYYALSENSE BAYESIAN GREEN LEDGER FRAMEWORK/);
    assert.doesNotMatch(html, /EU COMPLIANCE AUDIT CERTIFICATE/);
    assert.doesNotMatch(html, /Ledger Chain SHA-256 Verified/);
    assert.match(html, /OFFLINE DPP PREVIEW/);
    assert.match(html, /Compliance status unavailable in this offline preview/);
    assert.doesNotMatch(html, /Compliance: Compliant/);
    assert.match(html, /Illustrative Demo Data — Not Certified/);
    assert.match(html, /ILLUSTRATIVE DEMO PREVIEW — NOT ISSUED BY LIVE GREEN LEDGER/);
  });
});
