import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RegulatorEventSummary from "../components/RegulatorEventSummary";
import CitizenWorkspaceClient from "../components/CitizenWorkspaceClient";
import CitizenRecordsDisclosure from "../components/CitizenRecordsDisclosure";
import { simulatedEnforcementAction } from "../lib/simulated-enforcement";

let VisualRiverCanvasSimulator: React.ComponentType;

before(async () => {
  const buildRoot = path.resolve(__dirname, "..");
  const moduleInternals = Module as unknown as {
    _resolveFilename: (
      request: string,
      parent: NodeModule | undefined,
      isMain: boolean,
      options?: unknown,
    ) => string;
  };
  const origResolve = moduleInternals._resolveFilename;
  moduleInternals._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith("@/")) {
      return origResolve.call(this, path.join(buildRoot, request.slice(2)), parent, isMain, options);
    }
    return origResolve.call(this, request, parent, isMain, options);
  };

  ({ default: VisualRiverCanvasSimulator } = await import("../components/VisualRiverCanvasSimulator"));
});

test("simulator renders local demo readings and local-only enforcement feedback", () => {
  const html = renderToStaticMarkup(React.createElement(VisualRiverCanvasSimulator));
  assert.match(html, /SIMULATED STATION READINGS/);
  assert.match(html, /NOT OFFICIAL TNPCB OBSERVATIONS/);
  assert.match(html, /Run simulated Section 33A action/);
  assert.match(html, /SIMULATION ACTIVITY LOG/);
  assert.doesNotMatch(html, /LIVE TNPCB STATION TELEMETRY/);
  assert.doesNotMatch(html, /Order Dispatched to TANGEDCO/);
  assert.doesNotMatch(html, /SCADA COMMAND CENTER|CRITICAL OVERRUN ALARM|STREAM STABLE/);
  // Real places must not be linked to made-up discharges, and the method must match its description.
  assert.doesNotMatch(html, /Arulpuram|Kasipalayam|Mangalam|Illegal|COMPLIANT/i);
  assert.doesNotMatch(html, /Advection|differential|SAFE: Drinking/i);
  assert.match(html, /factories, flows and salt levels are not real/);

  const afterLocalAction = simulatedEnforcementAction(true);
  assert.equal(afterLocalAction.buttonLabel, "Simulated enforcement action recorded");
  assert.match(afterLocalAction.logMessage, /recorded locally/);
  assert.match(afterLocalAction.logMessage, /no notice was sent to TNPCB or TANGEDCO/);
  assert.doesNotMatch(afterLocalAction.logMessage, /order dispatched/i);
});

test("regulator overview describes persisted event review without claiming live telemetry", () => {
  const html = renderToStaticMarkup(
    React.createElement(RegulatorEventSummary, { name: "Regulator" }),
  );
  assert.match(html, /persisted discharge event records/);
  assert.match(html, /ledger entries/);
  assert.match(html, /does not provide live sensor telemetry/);
  assert.doesNotMatch(html, /real-time industrial discharge telemetry/i);
});

test("citizen disclosure describes environmental records and provenance without asserting compliance", () => {
  const html = renderToStaticMarkup(React.createElement(CitizenRecordsDisclosure));
  assert.match(html, /environmental records, their provenance, and verification status/);
  assert.match(html, /do not independently establish environmental compliance/);
  assert.doesNotMatch(html, /enables verifiable compliance/i);
});

test("citizen water card is labelled as example data and makes no safety claim", () => {
  const html = renderToStaticMarkup(React.createElement(CitizenWorkspaceClient));
  assert.match(html, /Example data, not real water readings/);
  assert.match(html, /Do not use this card to decide whether water is safe/);
  assert.doesNotMatch(html, /Safe for|Excellent|Updated:|Is My Water Safe|WhatsApp/i);
  assert.doesNotMatch(html, /Avinashi|Velampalayam|Kumaran|Dharapuram/);
});
