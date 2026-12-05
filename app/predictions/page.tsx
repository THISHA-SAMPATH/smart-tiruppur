import PredictionsWorkspace from "@/components/prediction/PredictionsWorkspace";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function PredictionsPage() {
  await requireServerPageAuth({
    allowedRoles: ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"],
    callbackUrl: "/predictions",
  });
  return <PredictionsWorkspace />;
}
