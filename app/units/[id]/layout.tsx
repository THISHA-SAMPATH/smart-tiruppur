import type { ReactNode } from "react";
import { requireServerPageAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function UnitDetailLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await requireServerPageAuth({
    unitId: id,
    callbackUrl: `/units/${id}`,
  });
  return <>{children}</>;
}

