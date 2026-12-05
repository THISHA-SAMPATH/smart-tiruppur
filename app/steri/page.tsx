import SteriWorkspace from "@/components/steri/SteriWorkspace";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function SteriPage() {
  await requireServerPageAuth({
    allowedRoles: ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"],
    callbackUrl: "/steri",
  });
  return <SteriWorkspace />;
}
