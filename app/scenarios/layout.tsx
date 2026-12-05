import type { ReactNode } from "react";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function ScenariosLayout({ children }: { children: ReactNode }) {
  await requireServerPageAuth({ callbackUrl: "/scenarios" });
  return <>{children}</>;
}

