import type { ReactNode } from "react";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function TerrainMapPrototypeLayout({ children }: { children: ReactNode }) {
  await requireServerPageAuth({
    allowedRoles: ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"],
    callbackUrl: "/terrain-map-prototype",
  });
  return <>{children}</>;
}
