// Builds the offline 3D showcase: one HTML file that opens from disk with no server, login or network.
// Usage: npm run showcase [-- output.html]
// With --web it adds on-screen buttons and a phone layout; `npm run build` uses this for the public /3d page.
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const root = process.cwd();
const args = process.argv.slice(2);
const web = args.includes("--web");
const output = path.resolve(root, args.find((arg) => !arg.startsWith("--")) ?? "dist-showcase/noyyal-3d-showcase.html");
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const round = (value) => Math.round(value * 1e5) / 1e5;
const flat = (points) => points.flatMap((p) => [round(p[0]), round(p[1])]);

// Only open data belongs here. data/restricted (TNGIS) must never be embedded in a shareable file.
const dem = readJson("data/dem/derived/tiruppur-copernicus-glo30-grid.json");
const inside = ([lon, lat]) =>
  lon > dem.bounds.minLon && lon < dem.bounds.maxLon && lat > dem.bounds.minLat && lat < dem.bounds.maxLat;
const elevations = Int16Array.from(dem.elevations, (metres) => {
  if (!Number.isFinite(metres)) throw new Error("The elevation grid has gaps; refusing to invent terrain.");
  return Math.round(metres * 10);
});

const MAJOR = new Set(["trunk", "trunk_link", "primary", "primary_link", "secondary", "tertiary"]);
const roads = { major: [], minor: [] };
for (const { properties, geometry } of readJson("public/geo/tiruppur-urban-roads.geojson").features) {
  if (geometry?.type !== "LineString" || !geometry.coordinates.every(inside)) continue;
  roads[MAJOR.has(properties.highway) ? "major" : "minor"].push(flat(geometry.coordinates));
}

const buildings = new Map();
for (const name of ["tiruppur-buildings", "tiruppur-urban-buildings", "tiruppur-buildings-expanded-urban-extent"]) {
  for (const { properties, geometry } of readJson(`public/geo/${name}.geojson`).features) {
    if (geometry?.type !== "Polygon" || !geometry.coordinates[0].every(inside)) continue;
    const id = String(properties["@id"] ?? properties.osm_id).replace(/\D/g, "");
    if (!buildings.has(id)) buildings.set(id, flat(geometry.coordinates[0]));
  }
}

const data = {
  dem: {
    width: dem.width,
    height: dem.height,
    bounds: dem.bounds,
    decimetres: Buffer.from(elevations.buffer).toString("base64"),
  },
  waterways: readJson("public/geo/noyyal-river.geojson").features.map(({ properties, geometry }) => ({
    type: "Feature",
    properties: { id: properties.id, name: properties.name },
    geometry,
  })),
  roads,
  buildings: [...buildings.values()],
  stations: readJson("public/geo/tnpcb-noyyal-stations.json").map((s) => ({ name: s.station_name, lon: s.longitude, lat: s.latitude })),
};

const bundle = await build({
  entryPoints: [path.join(root, "showcase/main.ts")],
  bundle: true,
  minify: true,
  write: false,
  format: "iife",
  target: "es2020",
  legalComments: "inline",
});

// "</" must not appear inside an inline script element.
const safe = (text) => text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const html = fs
  .readFileSync(path.join(root, "showcase/index.template.html"), "utf8")
  .replace("<body>", web ? '<body class="web">' : "<body>")
  .replace(/This computer cannot show[^<]*<br>[^<]*/, (text) => (web ? "This device cannot show the 3D model." : text))
  .replace("/*DATA*/", () => JSON.stringify(data).replace(/</g, "\\u003c"))
  .replace("/*SCRIPT*/", () => safe(bundle.outputFiles[0].text));
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, html);
console.log(
  `${path.relative(root, output)}  ${(html.length / 1e6).toFixed(1)} MB  ` +
    `${roads.major.length + roads.minor.length} streets, ${buildings.size} buildings, ${data.waterways.length} waterways`,
);
