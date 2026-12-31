# Restricted regional road extract

`tiruppur-roads.tngis.geojson` is an eight-feature regional road export that
the application ingests as TNGIS regional Major District Road geometry. Its
embedded layer identifier is `major_district_roads`, its export timestamp is
`2026-10-06T12:00:12.862Z`, and its coordinate reference is EPSG:4326. The
export does not record the exact source-layer URL or a reproducible query.

The repository does not contain the exact source-layer URL, a dataset-specific
license, or written permission to redistribute this export. The TNGIS portal
states that its GIS data may not be shared or published in public media without
prior TNGIS/TNeGA approval: <https://tngis.tn.gov.in/faq.html>.

The source file is not tracked in git. A user who has separately confirmed
authorization can place their own copy here for local development; without it,
the tests that need it are skipped. It is not a public static asset. The local route serves
it only when `NODE_ENV=development` and `TNGIS_ROADS_LOCAL_AUTHORIZED=true` are
both set. This flag is an access gate, not evidence of permission. Public maps
continue to use the separate OSM urban road extract; regional road coverage is
unavailable in public deployments until redistribution permission is recorded.
