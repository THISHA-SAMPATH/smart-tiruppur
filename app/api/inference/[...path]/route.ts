import { NextRequest } from "next/server";
import { handleInferenceProxy } from "@/lib/inference-proxy";

export const dynamic = "force-dynamic";

type InferenceRouteContext = {
  params: Promise<{ path?: string[] }>;
};

export async function GET(
  request: NextRequest,
  context: InferenceRouteContext,
) {
  const resolvedParams = await context.params;
  return handleInferenceProxy(request, resolvedParams?.path);
}

export async function POST(
  request: NextRequest,
  context: InferenceRouteContext,
) {
  const resolvedParams = await context.params;
  return handleInferenceProxy(request, resolvedParams?.path);
}

export async function PUT(
  request: NextRequest,
  context: InferenceRouteContext,
) {
  const resolvedParams = await context.params;
  return handleInferenceProxy(request, resolvedParams?.path);
}

export async function PATCH(
  request: NextRequest,
  context: InferenceRouteContext,
) {
  const resolvedParams = await context.params;
  return handleInferenceProxy(request, resolvedParams?.path);
}

export async function DELETE(
  request: NextRequest,
  context: InferenceRouteContext,
) {
  const resolvedParams = await context.params;
  return handleInferenceProxy(request, resolvedParams?.path);
}
