/**
 * TNGIS roads have no documented public redistribution permission. This gate
 * permits access only from explicitly authorized local development sessions.
 */
export function isAuthorizedLocalTngisRoadAccess(
  nodeEnv: string | undefined,
  localAuthorization: string | undefined,
): boolean {
  return nodeEnv === "development" && localAuthorization === "true";
}
