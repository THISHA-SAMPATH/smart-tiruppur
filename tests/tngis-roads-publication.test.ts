import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { GET } from "../app/api/local-data/tngis-roads/route";
import { isAuthorizedLocalTngisRoadAccess } from "../lib/local-data/tngis-roads-access";

test("regional TNGIS roads are denied unless explicitly authorized in local development", async () => {
  assert.equal(
    fs.existsSync(path.join(process.cwd(), "public", "geo", "tiruppur-roads.geojson")),
    false,
    "the restricted extract must not remain a public static asset",
  );
  assert.equal(isAuthorizedLocalTngisRoadAccess("production", "true"), false);
  assert.equal(isAuthorizedLocalTngisRoadAccess("development", undefined), false);
  assert.equal(isAuthorizedLocalTngisRoadAccess("development", "false"), false);
  assert.equal(isAuthorizedLocalTngisRoadAccess("development", "true"), true);

  const previousNodeEnv = Object.getOwnPropertyDescriptor(process.env, "NODE_ENV");
  const previousAuthorization = process.env.TNGIS_ROADS_LOCAL_AUTHORIZED;
  try {
    Object.defineProperty(process.env, "NODE_ENV", {
      value: "production",
      configurable: true,
      enumerable: true,
      writable: true,
    });
    process.env.TNGIS_ROADS_LOCAL_AUTHORIZED = "true";
    assert.equal((await GET()).status, 404);

    Object.defineProperty(process.env, "NODE_ENV", {
      value: "development",
      configurable: true,
      enumerable: true,
      writable: true,
    });
    delete process.env.TNGIS_ROADS_LOCAL_AUTHORIZED;
    assert.equal((await GET()).status, 404);

    process.env.TNGIS_ROADS_LOCAL_AUTHORIZED = "true";
    const response = await GET();
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    // The extract is not tracked in git: without a local copy the route must report 404.
    if (fs.existsSync(path.join(process.cwd(), "data", "restricted", "tiruppur-roads.tngis.geojson"))) {
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.type, "FeatureCollection");
      assert.equal(payload.features.length, 8);
    } else {
      assert.equal(response.status, 404);
    }
  } finally {
    if (previousNodeEnv) Object.defineProperty(process.env, "NODE_ENV", previousNodeEnv);
    else Reflect.deleteProperty(process.env, "NODE_ENV");
    if (previousAuthorization === undefined) delete process.env.TNGIS_ROADS_LOCAL_AUTHORIZED;
    else process.env.TNGIS_ROADS_LOCAL_AUTHORIZED = previousAuthorization;
  }
});
