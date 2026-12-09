import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AboutPage from "../app/about/page";

test("About page describes modeled assessments and DPP records without unsupported guarantees", () => {
  const html = renderToStaticMarkup(React.createElement(AboutPage));

  assert.match(html, /confidence and evidence availability depend on input quality and validation/);
  assert.match(html, /organize environmental records and their provenance for review/);
  assert.match(html, /do not independently establish compliance or prove environmental stewardship/);
  assert.match(html, /modeled assessments are distinct from measured observations/);
  assert.match(html, /using simulated inputs/);
  assert.match(html, /not measured plume observations/);

  assert.doesNotMatch(html, /high-confidence evidence without false accusations/i);
  assert.doesNotMatch(html, /that prove environmental stewardship to international apparel brands/i);
  assert.doesNotMatch(html, /eliminating false penalties/i);
  assert.doesNotMatch(html, /verify fabric environmental compliance/i);
  assert.doesNotMatch(html, /Real-time FIRKA zone risk modeling/i);
});
