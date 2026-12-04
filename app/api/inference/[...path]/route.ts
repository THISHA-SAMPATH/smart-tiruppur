import { NextRequest } from "next/server";
import { handleInferenceProxy } from "@/lib/inference-proxy";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: { path?: string[] } },
) {
  return handleInferenceProxy(request, context.params?.path);
}

export async function POST(
  request: NextRequest,
  context: { params: { path?: string[] } },
) {
  return handleInferenceProxy(request, context.params?.path);
}

export async function PUT(
  request: NextRequest,
  context: { params: { path?: string[] } },
) {
  return handleInferenceProxy(request, context.params?.path);
}

export async function PATCH(
  request: NextRequest,
  context: { params: { path?: string[] } },
) {
  return handleInferenceProxy(request, context.params?.path);
}

export async function DELETE(
  request: NextRequest,
  context: { params: { path?: string[] } },
) {
  return handleInferenceProxy(request, context.params?.path);
}
