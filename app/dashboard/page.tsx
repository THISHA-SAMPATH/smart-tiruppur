import { redirect } from "next/navigation";
import { getRoleDefaultDashboard, requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function DashboardRedirectPage() {
  const user = await requireServerPageAuth({ callbackUrl: "/dashboard" });
  redirect(getRoleDefaultDashboard(user.role));
}
