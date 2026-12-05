import ActionsWorkspace from "@/components/actions/ActionsWorkspace";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function ActionsPage() {
  const user = await requireServerPageAuth({
    allowedRoles: ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"],
    callbackUrl: "/actions",
  });
  return <ActionsWorkspace userRole={user.role} />;
}
