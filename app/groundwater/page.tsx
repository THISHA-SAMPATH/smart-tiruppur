import GroundwaterWorkspace from "@/components/GroundwaterWorkspace";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function GroundwaterPage() {
  await requireServerPageAuth({
    allowedRoles: ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"],
    callbackUrl: "/groundwater",
  });
  return <GroundwaterWorkspace />;
}
