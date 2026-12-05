"use client";

import { useEffect } from "react";
import type { LedgerUnit } from "@/lib/types";

export interface IndustrialUnitGeo extends LedgerUnit {
  coordinates?: [number, number] | null;
}

/**
 * Public /map intentionally does NOT query restricted operational Ledger
 * endpoints (/api/ledger/units) or render operational unit compliance records.
 * Industrial cluster zones remain visible via the public IndustrialAreasLayer.
 */
export default function IndustrialUnitsLayer({
  onUnitsLoaded,
}: {
  onUnitsLoaded?: (units: IndustrialUnitGeo[]) => void;
}) {
  useEffect(() => {
    onUnitsLoaded?.([]);
  }, [onUnitsLoaded]);

  return null;
}
