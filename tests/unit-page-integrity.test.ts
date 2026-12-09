import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import UnitComplianceStatus from "../components/UnitComplianceStatus";
import UnitProfileSectionHeading from "../components/UnitProfileSectionHeading";

test("unit page initial status is neutral while the ledger profile is loading", () => {
  const html = renderToStaticMarkup(
    React.createElement(UnitComplianceStatus, { status: null, loading: true }),
  );

  assert.match(html, /Loading status/);
  assert.doesNotMatch(html, />\s*Compliant\s*</);
  assert.doesNotMatch(html, />\s*Non-compliant\s*</);
});

test("unit page reports missing or unrecognized compliance as unavailable", () => {
  for (const status of [null, undefined, "", "pending review unknown"]) {
    const html = renderToStaticMarkup(
      React.createElement(UnitComplianceStatus, { status }),
    );
    assert.match(html, /Status unavailable/);
    assert.doesNotMatch(html, />\s*Compliant\s*</);
    assert.doesNotMatch(html, />\s*Non-compliant\s*</);
  }
});

test("loaded unit records retain explicit compliant and non-compliant states", () => {
  const compliant = renderToStaticMarkup(
    React.createElement(UnitComplianceStatus, { status: "Compliant" }),
  );
  const nonCompliant = renderToStaticMarkup(
    React.createElement(UnitComplianceStatus, { status: "Non-compliant" }),
  );

  assert.match(compliant, />Compliant</);
  assert.match(compliant, /rgba\(16, 185, 129, 0\.12\)/);
  assert.match(nonCompliant, />Non-compliant</);
  assert.match(nonCompliant, /rgba\(245, 158, 11, 0\.12\)/);
  assert.doesNotMatch(nonCompliant, /rgba\(16, 185, 129, 0\.12\)/);
  assert.match(
    renderToStaticMarkup(
      React.createElement(UnitComplianceStatus, { status: "Non-compliant", variant: "rating" }),
    ),
    />Non-compliant</,
  );
});

test("fresh ledger unit profiles are not labeled as live sensor telemetry", () => {
  const freshProfile = renderToStaticMarkup(
    React.createElement(UnitProfileSectionHeading, { stale: false }),
  );
  const staleProfile = renderToStaticMarkup(
    React.createElement(UnitProfileSectionHeading, { stale: true }),
  );

  assert.match(freshProfile, /Unit Profile &amp; Environmental Records/);
  assert.match(freshProfile, /Ledger Profile Record/);
  assert.doesNotMatch(freshProfile, /Live Sensor Telemetry|Operational Telemetry/);
  assert.match(staleProfile, /Offline Catalog Preview/);
});
