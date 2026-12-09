// Administrative FIRKA boundaries must come from an authorized authoritative
// geospatial dataset. The former center/radius generator created synthetic
// shapes and incorrectly attributed them to CGWB. It is intentionally disabled.
console.error(
  "FIRKA boundary generation is disabled: provide an authorized authoritative boundary dataset and its publication permission. No geometry was written.",
);
process.exitCode = 1;
