import MonitoringWorkspace from "@/components/MonitoringWorkspace";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function MonitoringPage() {
  await requireServerPageAuth({
    allowedRoles: ["ADMIN", "REGULATOR"],
    callbackUrl: "/monitoring",
  });
  return <MonitoringWorkspace />;
}
