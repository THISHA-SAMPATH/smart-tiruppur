// Administrative FIRKA boundaries must come from an authorized authoritative
// geospatial dataset. The former hand-entered bounding boxes were not boundaries
// and were incorrectly attributed to CGWB. This generator is intentionally disabled.
console.error(
  "FIRKA boundary generation is disabled: provide an authorized authoritative boundary dataset and its publication permission. No geometry was written.",
);
process.exitCode = 1;
