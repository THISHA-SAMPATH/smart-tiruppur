"""Reconcile embedded FIRKA baselines with CGWB Tamil Nadu 2024 Annexure I.

Uses only the Python standard library. The official values below are transcribed
from the CGWB PDF Annexure I, Tiruppur district FIRKA rows 975--1007. The script
reads the checked-out code registry and writes a row-level comparison CSV.
"""
from __future__ import annotations

import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).resolve().parent / "groundwater-registry-reconciliation.csv"

# official row number, canonical name, extractable resource (ham), total extraction (ham),
# stage (%), category. Source: CGWB Report on Dynamic Groundwater Resources of Tamil Nadu
# 2024, Annexure I, State-wise Ground Water Resources of India 2024, rows 975--1007.
OFFICIAL = [
    (975, "ALANGIYAM-DUP", 2420.12, 1467.65, 60.64, "Safe"),
    (976, "AVANASHI EAST", 677.76, 553.69, 81.69, "Semi Critical"),
    (977, "AVINASHI WEST", 1029.44, 1215.35, 118.06, "Over Exploited"),
    (978, "DHARAPURAM", 2066.50, 1321.15, 63.93, "Safe"),
    (979, "GUDIMANGALAM", 3067.92, 2741.34, 89.36, "Semi Critical"),
    (980, "KANGEYAM", 1725.96, 2483.85, 143.91, "Over Exploited"),
    (981, "KANNIVADI", 1111.02, 918.69, 82.69, "Semi Critical"),
    (982, "KARADIVAVI", 513.92, 690.56, 134.37, "Over Exploited"),
    (983, "KUNDADAM", 3183.87, 2739.06, 86.03, "Semi Critical"),
    (984, "KUNNUTHUR", 1397.26, 1482.80, 106.12, "Over Exploited"),
    (985, "KURICHIKOTTAI", 4154.68, 1344.99, 32.37, "Safe"),
    (986, "MADATHUKULAM", 3269.82, 2104.79, 64.37, "Safe"),
    (987, "MOOLANUR", 2190.54, 2721.30, 124.23, "Over Exploited"),
    (988, "NALLUR(T)", 342.97, 233.34, 68.04, "Safe"),
    (989, "NATHAKADAYUR", 1200.84, 983.98, 81.94, "Semi Critical"),
    (990, "PALLADAM", 955.39, 1665.77, 174.35, "Over Exploited"),
    (991, "PEDDAPPAMPATTI", 3665.65, 3010.18, 82.12, "Semi Critical"),
    (992, "PERIAVALAVADI", 2074.90, 2058.37, 99.20, "Critical"),
    (993, "PERUMANALLUR", 528.80, 466.30, 88.18, "Semi Critical"),
    (994, "PONGALORE", 2003.94, 1728.60, 86.26, "Semi Critical"),
    (995, "PONNAPURAM", 1233.14, 1081.10, 87.67, "Semi Critical"),
    (996, "SAMALAPURAM", 829.11, 1329.20, 160.32, "Over Exploited"),
    (997, "SANGARANDAMPALAYAM", 1319.02, 931.25, 70.60, "Semi Critical"),
    (998, "SEVUR", 1201.35, 1145.85, 95.38, "Critical"),
    (999, "SOUTH AVANASHIPALAYAM", 2045.54, 2204.25, 107.76, "Over Exploited"),
    (1000, "THUNGAVI", 3247.86, 2360.84, 72.69, "Semi Critical"),
    (1001, "TIRUPPUR NORTH", 230.69, 139.55, 60.49, "Safe"),
    (1002, "TIRUPPUR SOUTH", 403.86, 393.88, 97.53, "Critical"),
    (1003, "UDUMALAIPETTAI", 2727.35, 1199.25, 43.97, "Safe"),
    (1004, "UHIYUR", 839.56, 627.65, 74.76, "Semi Critical"),
    (1005, "UTHUKKULI", 1226.86, 984.80, 80.27, "Semi Critical"),
    (1006, "VELAMPALAYAM", 265.93, 311.12, 116.99, "Over Exploited"),
    (1007, "VELLAKOIL", 2792.67, 2142.54, 76.72, "Semi Critical"),
]


def parse_registry(source: str) -> list[dict[str, object]]:
    entries = re.findall(r"\{\s*zone_id:\s*\"([^\"]+)\"(?P<body>.*?)(?=\n  \},)", source, re.S)
    rows = []
    for zone_id, body in entries:
        name = re.search(r'name:\s*"([^"]+)"', body).group(1)
        resource = float(re.search(r"annual_extractable_resource_ham:\s*([\d.]+)", body).group(1))
        extraction = float(re.search(r"total_extraction_ham:\s*([\d.]+)", body).group(1))
        stage = float(re.search(r"stage_percent:\s*([\d.]+)", body).group(1))
        category = re.search(r'category:\s*"([^"]+)"', body).group(1)
        rows.append({
            "zone_id": zone_id,
            "name": name,
            "registry_resource_ham": resource,
            "registry_extraction_ham": extraction,
            "registry_stage_percent": stage,
            "registry_category": category,
        })
    return rows


def main() -> None:
    if OUT.exists() and "--overwrite" not in sys.argv[1:]:
        raise SystemExit(f"{OUT.name} is evidence for audited commit b1764c0d; pass --overwrite to replace it.")
    registry_text = (ROOT / "lib/groundwater/firka-registry.ts").read_text(encoding="utf-8")
    registry = {str(row["name"]).upper(): row for row in parse_registry(registry_text)}
    if len(registry) != 33 or len(OFFICIAL) != 33:
        raise SystemExit(f"Expected 33 rows on both sides; found {len(registry)} and {len(OFFICIAL)}")

    output = []
    for pdf_row, name, resource, extraction, stage, category in OFFICIAL:
        code = registry.get(name)
        if code is None:
            raise SystemExit(f"No registry name match: {name}")
        output.append({
            "firka": name,
            "cgwb_annexure_row": pdf_row,
            **code,
            "official_resource_ham": resource,
            "official_extraction_ham": extraction,
            "official_stage_percent": stage,
            "official_category": category,
            "resource_matches": code["registry_resource_ham"] == resource,
            "extraction_matches": code["registry_extraction_ham"] == extraction,
            "stage_matches_after_registry_1dp_rounding": round(stage, 1) == code["registry_stage_percent"],
            "category_matches": str(code["registry_category"]).casefold() == category.casefold(),
        })

    with OUT.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(output[0]))
        writer.writeheader()
        writer.writerows(output)

    print(f"rows={len(output)}")
    for key in ("resource_matches", "extraction_matches", "stage_matches_after_registry_1dp_rounding", "category_matches"):
        print(f"{key}={sum(bool(row[key]) for row in output)}")
    print(f"csv={OUT}")


if __name__ == "__main__":
    main()
