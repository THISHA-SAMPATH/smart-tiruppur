import { redirect } from "next/navigation";
import { authenticateRequest, type AuthenticatedServerUser } from "./api-security";
import type { Role } from "./db";

export function getRoleDefaultDashboard(role: Role): string {
  switch (role) {
    case "ADMIN":
      return "/admin";
    case "REGULATOR":
      return "/regulator";
    case "INDUSTRY":
      return "/industry";
    case "GROUNDWATER_OFFICER":
      return "/groundwater";
    case "CITIZEN":
      return "/citizen";
    default:
      return "/login";
  }
}

export async function getVerifiedServerUser(): Promise<AuthenticatedServerUser | null> {
  try {
    return await authenticateRequest();
  } catch {
    return null;
  }
}

export async function requireServerPageAuth(options?: {
  allowedRoles?: readonly Role[];
  callbackUrl?: string;
  unitId?: string;
}): Promise<AuthenticatedServerUser> {
  const user = await getVerifiedServerUser();

  if (!user) {
    const target = options?.callbackUrl
      ? `/login?callbackUrl=${encodeURIComponent(options.callbackUrl)}`
      : "/login";
    redirect(target);
  }

  if (options?.unitId !== undefined) {
    if (user.role === "INDUSTRY") {
      if (!user.industryUnitId || options.unitId !== user.industryUnitId) {
        redirect("/industry");
      }
    } else if (user.role === "GROUNDWATER_OFFICER" || user.role === "CITIZEN") {
      redirect(getRoleDefaultDashboard(user.role));
    }
  }

  if (options?.allowedRoles && !options.allowedRoles.includes(user.role)) {
    redirect(getRoleDefaultDashboard(user.role));
  }

  return user;
}

