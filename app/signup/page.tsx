import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import SignupClient from "@/components/SignupClient";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { getRoleDefaultDashboard, getVerifiedServerUser } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function SignupPage() {
  const cookieStore = await cookies();
  const hasSessionCookie = Boolean(cookieStore.get(SESSION_COOKIE_NAME)?.value);

  if (hasSessionCookie) {
    const verifiedUser = await getVerifiedServerUser();
    if (verifiedUser) {
      redirect(getRoleDefaultDashboard(verifiedUser.role));
    }
  }

  return <SignupClient />;
}
