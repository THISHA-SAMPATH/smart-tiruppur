import { NextResponse } from "next/server";
import { databaseUnavailableResponse, logServerError } from "@/lib/api-security";
import { DatabaseUnavailableError } from "@/lib/db";
import { InvalidVerifyBatchSizeError } from "./audit-verify";
import {
  ActionConflictError,
  ActionForbiddenError,
  ActionNotFoundError,
  ActionValidationError,
} from "./validation";

export function handleActionRouteError(
  context: string,
  error: unknown,
  fallbackMessage: string,
): NextResponse {
  if (
    error instanceof ActionValidationError ||
    error instanceof InvalidVerifyBatchSizeError
  ) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof ActionForbiddenError) {
    return NextResponse.json({ error: error.message }, { status: 403 });
  }
  if (error instanceof ActionNotFoundError) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof ActionConflictError) {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof DatabaseUnavailableError) {
    logServerError(context, error);
    return databaseUnavailableResponse();
  }

  logServerError(context, error);
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}

