import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import IndustryComplianceRating from "../components/IndustryComplianceRating";
import UnitCard from "../components/UnitCard";
import UnitComplianceStatus from "../components/UnitComplianceStatus";
import { FALLBACK_UNITS } from "../lib/ledger/fallback-units";
import type { LedgerUnit } from "../lib/types";

function renderUnitCard(status: string | null | undefined) {
  const unit = {
    ...FALLBACK_UNITS[0],
    compliance_status: status,
  } as LedgerUnit;
  return renderToStaticMarkup(React.createElement(UnitCard, { unit }));
}

test("fallback unit profiles carry unavailable compliance rather than affirmative claims", () => {
  assert.ok(FALLBACK_UNITS.every((unit) => unit.compliance_status === "Unavailable"));
  const html = renderUnitCard(FALLBACK_UNITS[0].compliance_status);
  assert.match(html, /Status unavailable/);
  assert.doesNotMatch(html, />\s*Compliant\s*</);
  assert.doesNotMatch(html, /rgba\(16, 185, 129, 0\.12\)/);
});

test("UnitCard uses exact compliant, non-compliant, and neutral unknown presentations", () => {
  const compliant = renderUnitCard("Compliant");
  const nonCompliant = renderUnitCard("Non-compliant");
  const missing = renderUnitCard(null);
  const unknown = renderUnitCard("Pending external review");

  assert.match(compliant, />Compliant</);
  assert.match(compliant, /rgba\(16, 185, 129, 0\.12\)/);
  assert.match(nonCompliant, />Non-compliant</);
  assert.match(nonCompliant, /rgba\(245, 158, 11, 0\.12\)/);
  assert.doesNotMatch(nonCompliant, /rgba\(16, 185, 129, 0\.12\)/);
  for (const html of [missing, unknown]) {
    assert.match(html, /Status unavailable/);
    assert.match(html, /rgba\(100, 116, 139, 0\.10\)/);
    assert.doesNotMatch(html, /rgba\(16, 185, 129, 0\.12\)/);
  }
});

test("stale unit detail and industry compliance renderers suppress fallback status", () => {
  const fallbackStatus = FALLBACK_UNITS[0].compliance_status;
  const unitDetail = renderToStaticMarkup(
    React.createElement(UnitComplianceStatus, { status: fallbackStatus, stale: true }),
  );
  const industry = renderToStaticMarkup(
    React.createElement(IndustryComplianceRating, { status: "Compliant", stale: true }),
  );

  for (const html of [unitDetail, industry]) {
    assert.match(html, /Status unavailable/);
    assert.doesNotMatch(html, />\s*Compliant\s*</);
    assert.doesNotMatch(html, /#059669|#10b981/);
  }
});

test("verified online compliance values remain visible with their matching visual state", () => {
  const onlineCompliant = renderToStaticMarkup(
    React.createElement(IndustryComplianceRating, { status: "Compliant", stale: false }),
  );
  const onlineNonCompliant = renderToStaticMarkup(
    React.createElement(IndustryComplianceRating, { status: "Non-compliant", stale: false }),
  );

  assert.match(onlineCompliant, />Compliant</);
  assert.match(onlineCompliant, /#059669/);
  assert.match(onlineNonCompliant, />Non-compliant</);
  assert.match(onlineNonCompliant, /#d97706/);
  assert.doesNotMatch(onlineNonCompliant, /#059669/);
});
