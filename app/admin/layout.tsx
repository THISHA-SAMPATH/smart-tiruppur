import type { ReactNode } from "react";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireServerPageAuth({
    allowedRoles: ["ADMIN"],
    callbackUrl: "/admin",
  });
  return <>{children}</>;
}

