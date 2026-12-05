import EvidenceWorkspace from "@/components/EvidenceWorkspace";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function EvidencePage() {
  await requireServerPageAuth({
    allowedRoles: ["ADMIN", "REGULATOR"],
    callbackUrl: "/evidence",
  });
  return <EvidenceWorkspace />;
}
