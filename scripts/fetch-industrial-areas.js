const fs = require("fs");
const path = require("path");
const https = require("https");

const OUTPUT_DIR = path.join(__dirname, "..", "public", "geo");
const OUTPUT_FILE = path.join(OUTPUT_DIR, "tiruppur-industrial-areas.geojson");

const query = `[out:json][timeout:45];
(
  way["landuse"="industrial"](10.95,77.15,11.25,77.55);
  relation["landuse"="industrial"](10.95,77.15,11.25,77.55);
  way["industrial"](10.95,77.15,11.25,77.55);
);
out body;
>;
out skel qt;`;

function fetchOverpassData() {
  return new Promise((resolve, reject) => {
    const postData = `data=${encodeURIComponent(query)}`;
    const req = https.request(
      "https://overpass-api.de/api/interpreter",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(postData),
          "User-Agent": "SmartTiruppur/1.0",
        },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          try {
            const data = JSON.parse(body);
            if (res.statusCode < 200 || res.statusCode >= 300) {
              reject(new Error(`Overpass returned HTTP ${res.statusCode}`));
              return;
            }
            resolve(data);
          } catch (e) {
            reject(new Error("Failed to parse Overpass response: " + e.message));
          }
        });
      },
    );

    req.on("error", reject);
    req.write(postData);
    req.end();
  });
}

function osmToGeoJSON(osmData) {
  const nodes = new Map();
  const ways = [];

  for (const element of osmData.elements || []) {
    if (element.type === "node") nodes.set(element.id, [element.lon, element.lat]);
    else if (element.type === "way") ways.push(element);
  }

  const features = [];
  for (const way of ways) {
    const coords = (way.nodes || []).map((nodeId) => nodes.get(nodeId));
    if (coords.length < 4 || coords.some((coord) => !coord)) continue;

    const first = coords[0];
    const last = coords[coords.length - 1];
    // Only accept a source-closed OSM way as a polygon; do not invent a closing edge.
    if (first[0] !== last[0] || first[1] !== last[1]) continue;

    features.push({
      type: "Feature",
      id: `way/${way.id}`,
      properties: {
        id: way.id,
        osm_type: "way",
        osm_id: way.id,
        ...way.tags,
        name: way.tags?.name || way.tags?.description || null,
        landuse: way.tags?.landuse || null,
        industrial_type: way.tags?.industrial || null,
        source: "OpenStreetMap",
        sourceType: "OPEN_DATA",
      },
      geometry: { type: "Polygon", coordinates: [coords] },
    });
  }

  return {
    type: "FeatureCollection",
    name: "Tiruppur mapped industrial land-use features",
    source: "OpenStreetMap",
    sourceType: "OPEN_DATA",
    license: "Open Database License (ODbL) 1.0",
    attribution: "OpenStreetMap contributors",
    attributionUrl: "https://www.openstreetmap.org/copyright",
    coordinateReferenceSystem: "OGC:CRS84 (longitude, latitude)",
    features,
  };
}

async function main() {
  console.log("Fetching mapped industrial land-use features from OpenStreetMap...");
  try {
    const osmData = await fetchOverpassData();
    const geojson = osmToGeoJSON(osmData);
    console.log(`Converted ${geojson.features.length} mapped industrial polygons.`);

    // Preserve the existing file on empty or unsupported results. Never substitute
    // named rectangles or other geometry that did not come from the source.
    if (geojson.features.length === 0) {
      console.log("No supported mapped polygons returned; existing dataset was not replaced.");
      return;
    }

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(geojson, null, 2), "utf8");
    console.log(`Saved source-attributed OpenStreetMap data to ${OUTPUT_FILE}`);
  } catch (err) {
    console.error("Could not acquire OpenStreetMap industrial polygons:", err.message);
    console.log("Existing dataset was preserved; no substitute geometry was generated.");
  }
}

if (require.main === module) main();

module.exports = { osmToGeoJSON };
