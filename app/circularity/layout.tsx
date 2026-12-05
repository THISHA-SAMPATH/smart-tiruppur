import type { ReactNode } from "react";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function CircularityLayout({ children }: { children: ReactNode }) {
  await requireServerPageAuth({ callbackUrl: "/circularity" });
  return <>{children}</>;
}

