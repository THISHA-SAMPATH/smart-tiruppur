import Link from "next/link";
import { requireServerPageAuth } from "@/lib/server-auth";
import CitizenReportSection from "@/components/CitizenReportSection";
import CitizenWorkspaceClient from "@/components/CitizenWorkspaceClient";
import CitizenRecordsDisclosure from "@/components/CitizenRecordsDisclosure";

export const dynamic = "force-dynamic";

export default async function CitizenDashboardPage() {
  const currentUser = await requireServerPageAuth({
    allowedRoles: ["ADMIN", "CITIZEN"],
    callbackUrl: "/citizen",
  });

  return (
    <div className="workspace-page">
      <header className="workspace-header">
        <div>
          <p className="eyebrow">CIVIC TRANSPARENCY / CITIZEN PORTAL</p>
          <h1>Public Environmental Overview</h1>
          <p>
            Welcome, {currentUser?.name || "Citizen"}. Public transparency interface for Tiruppur industrial water stewardship and Digital Product Passport verification.
          </p>
        </div>
        <Link href="/verify" className="btn">
          Verify Product Passport ↗
        </Link>
      </header>

      {/* Example water readings and rewards */}
      <CitizenWorkspaceClient />

      {/* Intro Cards */}
      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "18px", marginBottom: "32px" }}>
        <div className="card">
          <span className="card-index">[ PUBLIC INTELLIGENCE ]</span>
          <h3 style={{ fontSize: "20px", margin: "8px 0" }}>Water Stewardship & Transparency</h3>
          <CitizenRecordsDisclosure />
        </div>

        <div className="card" style={{ border: "1px solid var(--teal)" }}>
          <span className="card-index">[ SIMULATION ]</span>
          <h3 style={{ fontSize: "20px", margin: "8px 0" }}>River mixing simulator</h3>
          <p className="small muted">
            Release waste from demo factories and see how much the salt in the river changes. Uses example numbers.
          </p>
          <Link href="/simulator" className="module-link" style={{ marginTop: "12px", display: "inline-block", color: "var(--teal)" }}>
            Open the simulator →
          </Link>
        </div>
      </section>

      {/* Active Citizen Incident Report Loop */}
      <CitizenReportSection />
    </div>
  );
}

