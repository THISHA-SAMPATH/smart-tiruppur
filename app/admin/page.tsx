import Link from "next/link";
import { requireServerPageAuth } from "@/lib/server-auth";
import { db } from "@/lib/db";
import { fetchServerGlobalEvents, fetchServerLedgerUnits } from "@/lib/ledger-proxy";
import { fetchServerGroundwaterZones } from "@/lib/groundwater-proxy";
import TnpcbReportButton from "@/components/TnpcbReportButton";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const currentUser = await requireServerPageAuth({
    allowedRoles: ["ADMIN"],
    callbackUrl: "/admin",
  });

  // Fetch metrics from DB and existing services (degrade gracefully if DB is unavailable)
  let userCount = 0;
  let activeUserCount = 0;
  let dbUnavailable = false;
  try {
    userCount = await db.user.count();
    activeUserCount = await db.user.count({ where: { active: true } });
  } catch {
    dbUnavailable = true;
  }

  const [unitsRes, eventsRes, zonesRes] = await Promise.all([
    fetchServerLedgerUnits(),
    fetchServerGlobalEvents(),
    fetchServerGroundwaterZones(),
  ]);

  const unitsCount = unitsRes.data?.length ?? 0;
  const eventsCount = eventsRes.data?.length ?? 0;
  const flaggedEventsCount = eventsRes.data?.filter((e) => e.status === "flagged").length ?? 0;
  const zonesCount = zonesRes.data?.length ?? 0;

  return (
    <div className="workspace-page">
      <header className="workspace-header">
        <div>
          <p className="eyebrow">SYSTEM CONTROL CENTRE / ADMIN</p>
          <h1>Admin Dashboard</h1>
          <p>
            Welcome, {currentUser?.name}. Complete platform overview, system controls, and access management.
          </p>
        </div>
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <TnpcbReportButton />
          <Link href="/admin/users" className="btn-ghost" style={{ border: "1px solid var(--hairline)" }}>
            Manage Users ({userCount}) →
          </Link>
        </div>
      </header>

      {/* Summary Stat Cards */}
      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px", marginBottom: "32px" }}>
        <div className="card">
          <p className="small muted" style={{ margin: 0 }}>Registered Platform Users</p>
          <strong style={{ fontSize: "28px", fontFamily: "Fraunces, serif" }}>
            {dbUnavailable ? "—" : userCount}
          </strong>
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            {dbUnavailable ? "Database temporarily unavailable" : `${activeUserCount} active user sessions`}
          </p>
        </div>

        <div className="card">
          <p className="small muted" style={{ margin: 0 }}>Connected Industrial Facilities</p>
          <strong style={{ fontSize: "28px", fontFamily: "Fraunces, serif" }}>{unitsCount}</strong>
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            {unitsRes.stale ? "Offline fallback catalog preview" : "Monitored CETP/ZLD units"}
          </p>
        </div>

        <div className="card">
          <p className="small muted" style={{ margin: 0 }}>Evidence Ledger Activity</p>
          <strong style={{ fontSize: "28px", fontFamily: "Fraunces, serif" }}>{eventsCount}</strong>
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            {eventsRes.error ? (
              <span>Ledger service unreachable</span>
            ) : (
              <span style={{ color: flaggedEventsCount > 0 ? "var(--madder)" : "var(--teal)" }}>
                {flaggedEventsCount} flagged incidents
              </span>
            )}
          </p>
        </div>

        <div className="card">
          <p className="small muted" style={{ margin: 0 }}>FIRKA Groundwater Zones</p>
          <strong style={{ fontSize: "28px", fontFamily: "Fraunces, serif" }}>{zonesCount}</strong>
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            {zonesRes.stale ? "Local CGWB 2024 baseline fallback" : "CGWB 2024 baseline synced"}
          </p>
        </div>
      </section>

      {/* Admin Modules Navigation */}
      <section className="workspace-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">ADMINISTRATION & MONITORING</p>
            <h2>System Workspaces</h2>
          </div>
        </div>

        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "16px" }}>
          <Link href="/admin/users" className="card" style={{ textDecoration: "none", color: "inherit" }}>
            <span className="card-index">[ ADMIN 01 ]</span>
            <h3 style={{ fontSize: "20px", margin: "6px 0" }}>User & Access Management</h3>
            <p className="small muted">Manage roles, create accounts, set industrial unit assignments, and toggle user activation.</p>
            <span className="module-link" style={{ marginTop: "12px", display: "inline-block" }}>Manage users →</span>
          </Link>

          <Link href="/monitoring" className="card" style={{ textDecoration: "none", color: "inherit" }}>
            <span className="card-index">[ ADMIN 02 ]</span>
            <h3 style={{ fontSize: "20px", margin: "6px 0" }}>Discharge Operations</h3>
            <p className="small muted">Monitor industrial unit sensor streams and run simulated attribution inference events.</p>
            <span className="module-link" style={{ marginTop: "12px", display: "inline-block" }}>Open discharge ops →</span>
          </Link>

          <Link href="/evidence" className="card" style={{ textDecoration: "none", color: "inherit" }}>
            <span className="card-index">[ ADMIN 03 ]</span>
            <h3 style={{ fontSize: "20px", margin: "6px 0" }}>Evidence Ledger</h3>
            <p className="small muted">Review immutable cryptographic event logs and record regulator actions against flagged discharges.</p>
            <span className="module-link" style={{ marginTop: "12px", display: "inline-block" }}>View evidence ledger →</span>
          </Link>

          <Link href="/groundwater" className="card" style={{ textDecoration: "none", color: "inherit" }}>
            <span className="card-index">[ ADMIN 04 ]</span>
            <h3 style={{ fontSize: "20px", margin: "6px 0" }}>FIRKA Groundwater Outlook</h3>
            <p className="small muted">Assess CGWB 2024 groundwater extraction baselines and run scenario simulations across Tiruppur FIRKAs.</p>
            <span className="module-link" style={{ marginTop: "12px", display: "inline-block" }}>Open groundwater →</span>
          </Link>

          <Link href="/admin/settings" className="card" style={{ textDecoration: "none", color: "inherit" }}>
            <span className="card-index">[ ADMIN 05 ]</span>
            <h3 style={{ fontSize: "20px", margin: "6px 0" }}>System Configuration</h3>
            <p className="small muted">Inspect environment parameters, backend service endpoints, and database connection status.</p>
            <span className="module-link" style={{ marginTop: "12px", display: "inline-block" }}>System settings →</span>
          </Link>

          <Link href="/simulator" className="card" style={{ textDecoration: "none", color: "inherit", border: "1px solid var(--teal)" }}>
            <span className="card-index">[ ADMIN 06 ]</span>
            <h3 style={{ fontSize: "20px", margin: "6px 0" }}>Visual GIS Simulator 🎨</h3>
            <p className="small muted">Interactive spatial advection-dispersion river modeling, solenoid outfall valves, and live hydrograph controls.</p>
            <span className="module-link" style={{ marginTop: "12px", display: "inline-block", color: "var(--teal)" }}>Open GIS Simulator →</span>
          </Link>
        </div>
      </section>
    </div>
  );
}
