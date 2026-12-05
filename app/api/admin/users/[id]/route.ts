import { NextResponse } from "next/server";
import { DatabaseUnavailableError, db, Role } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import {
  ALL_VALID_ROLES,
  apiGeneralLimiter,
  applyRateLimit,
  databaseUnavailableResponse,
  logServerError,
  parseJsonBody,
  requireApiAuth,
  resolveRoleIndustryUnitAssignment,
  sanitizeUser,
  verifySameOrigin,
} from "@/lib/api-security";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, ["ADMIN"]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `admin_user_patch:${auth.user.id}`);
  if (limit) return limit;

  const resolvedParams = await params;
  const userId = typeof resolvedParams?.id === "string" ? resolvedParams.id.trim() : "";
  if (!userId || userId.length > 128) {
    return NextResponse.json({ error: "Valid user ID is required." }, { status: 400 });
  }

  const parsedBody = await parseJsonBody(request, 16 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const { name, role, industryUnitId, organization, active, password } = parsedBody.data;

    const existingUser = await db.user.findUnique({ where: { id: userId } });
    if (!existingUser) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const updateData: Record<string, unknown> = {};

    if (name !== undefined) {
      if (typeof name !== "string" || name.trim().length === 0 || name.trim().length > 120) {
        return NextResponse.json({ error: "Name must be a non-empty string (max 120 chars)." }, { status: 400 });
      }
      updateData.name = name.trim();
    }

    if (role !== undefined) {
      if (typeof role !== "string" || !ALL_VALID_ROLES.includes(role as Role)) {
        return NextResponse.json({ error: "Invalid role specified." }, { status: 400 });
      }
      if (auth.user.id === userId && role !== "ADMIN") {
        return NextResponse.json(
          { error: "You cannot demote your own admin account." },
          { status: 400 },
        );
      }
      updateData.role = role as Role;
    }

    const nextRole = role !== undefined ? (role as Role) : existingUser.role;
    const isRoleChangedFromIndustry =
      role !== undefined && existingUser.role === "INDUSTRY" && nextRole !== "INDUSTRY";

    const unitValidation = resolveRoleIndustryUnitAssignment({
      targetRole: nextRole,
      providedIndustryUnitId: industryUnitId,
      existingIndustryUnitId: existingUser.industryUnitId,
      isRoleChangedFromIndustry,
    });
    if (!unitValidation.ok) {
      return NextResponse.json({ error: unitValidation.error }, { status: 400 });
    }

    if (industryUnitId !== undefined || isRoleChangedFromIndustry) {
      updateData.industryUnitId = unitValidation.industryUnitId;
    }

    if (organization !== undefined) {
      if (organization !== null && (typeof organization !== "string" || organization.trim().length > 160)) {
        return NextResponse.json({ error: "Invalid organization." }, { status: 400 });
      }
      updateData.organization = typeof organization === "string" ? organization.trim() || null : null;
    }

    if (active !== undefined) {
      if (typeof active !== "boolean") {
        return NextResponse.json({ error: "active must be a boolean." }, { status: 400 });
      }
      if (auth.user.id === userId && active === false) {
        return NextResponse.json(
          { error: "You cannot deactivate your own admin account." },
          { status: 400 },
        );
      }
      updateData.active = active;
    }

    if (password !== undefined) {
      if (typeof password !== "string" || password.trim().length === 0 || password.length < 8 || password.length > 128) {
        return NextResponse.json(
          { error: "Password must be a string between 8 and 128 characters." },
          { status: 400 },
        );
      }
      updateData.passwordHash = await hashPassword(password);
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: "No valid update fields supplied." }, { status: 400 });
    }

    const shouldRevokeSessions =
      active === false ||
      (role !== undefined && role !== existingUser.role) ||
      password !== undefined;

    if (shouldRevokeSessions) {
      updateData.incrementTokenVersion = true;
    }

    const updatedUser = await db.user.update({
      where: { id: userId },
      data: updateData,
    });

    if (!updatedUser) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    return NextResponse.json({ success: true, user: sanitizeUser(updatedUser) });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      logServerError("PATCH /api/admin/users/[id]", error);
      return databaseUnavailableResponse();
    }
    logServerError("PATCH /api/admin/users/[id]", error);
    return NextResponse.json({ error: "Failed to update user." }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, ["ADMIN"]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `admin_user_delete:${auth.user.id}`);
  if (limit) return limit;

  try {
    const resolvedParams = await params;
    const userId = typeof resolvedParams?.id === "string" ? resolvedParams.id.trim() : "";
    if (!userId || userId.length > 128) {
      return NextResponse.json({ error: "Valid user ID is required." }, { status: 400 });
    }

    if (auth.user.id === userId) {
      return NextResponse.json(
        { error: "You cannot delete your own admin account." },
        { status: 400 },
      );
    }

    const deleted = await db.user.delete({ where: { id: userId } });
    if (!deleted) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: "User deleted." });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      logServerError("DELETE /api/admin/users/[id]", error);
      return databaseUnavailableResponse();
    }
    const errObj =
      typeof error === "object" && error !== null
        ? (error as { code?: unknown; message?: unknown })
        : {};
    const errMsg = String(errObj.message || "");
    if (
      errObj.code === "P2004" ||
      errMsg.includes("23514") ||
      errMsg.includes("ActionAuditEntry is append-only")
    ) {
      return NextResponse.json(
        {
          error:
            "Cannot delete user because immutable audit ledger entries exist. Deactivate the account instead.",
        },
        { status: 409 },
      );
    }
    if (errObj.code === "P2003") {
      return NextResponse.json(
        {
          error:
            "Cannot delete user because associated citizen reports exist. Deactivate the account instead.",
        },
        { status: 409 },
      );
    }
    logServerError("DELETE /api/admin/users/[id]", error);
    return NextResponse.json({ error: "Failed to delete user." }, { status: 500 });
  }
}
