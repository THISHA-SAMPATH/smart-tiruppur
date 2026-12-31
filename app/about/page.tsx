"use client";

import Link from "next/link";

export default function AboutPage() {
  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#faf9f5",
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        color: "#1f2a24",
      }}
    >
      {/* Hero Section */}
      <section
        style={{
          maxWidth: "1080px",
          margin: "0 auto",
          padding: "64px 24px 48px",
        }}
      >
        <div style={{ maxWidth: "820px" }}>
          <div
            style={{
              fontFamily: "'IBM Plex Mono', monospace",
              fontSize: "12px",
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: "#3e6b63",
              marginBottom: "12px",
              fontWeight: 600,
            }}
          >
            Noyyal River Basin • Smart City Intelligence Platform
          </div>
          <h1
            style={{
              font: "500 clamp(38px, 5vw, 60px) 'Fraunces', serif",
              lineHeight: 1.05,
              color: "#17251e",
              margin: "0 0 20px",
              letterSpacing: "-0.03em",
            }}
          >
            Pioneering Sustainable Growth for <em style={{ color: "#3e6b63", fontStyle: "normal" }}>Tiruppur</em>
          </h1>
          <p
            style={{
              fontSize: "18px",
              lineHeight: 1.6,
              color: "#4b5850",
              margin: "0 0 32px",
            }}
          >
            NoyyalSense brings together open map data, simulated river readings, tamper-evident records, and CGWB-based groundwater assessments to explore water management in Tiruppur&rsquo;s textile sector. It is a research prototype with no live river sensors.
          </p>
        </div>

        {/* Impact Metrics Banner */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            background: "#f6f3ea",
            border: "1px solid #d8d0bc",
            borderRadius: "12px",
            overflow: "hidden",
            marginTop: "16px",
          }}
        >
          <div style={{ padding: "24px", borderRight: "1px solid #d8d0bc" }}>
            <strong style={{ font: "500 36px 'Fraunces', serif", color: "#1f2a24", display: "block" }}>$4B+</strong>
            <span style={{ fontSize: "13px", color: "#4b5850" }}>Textile export economy context</span>
          </div>
          <div style={{ padding: "24px", borderRight: "1px solid #d8d0bc" }}>
            <strong style={{ font: "500 36px 'Fraunces', serif", color: "#3e6b63", display: "block" }}>6 FIRKAs</strong>
            <span style={{ fontSize: "13px", color: "#4b5850" }}>Groundwater Administrative Zones</span>
          </div>
          <div style={{ padding: "24px", borderRight: "1px solid #d8d0bc" }}>
            <strong style={{ font: "500 36px 'Fraunces', serif", color: "#2b3a67", display: "block" }}>SHA-256</strong>
            <span style={{ fontSize: "13px", color: "#4b5850" }}>Tamper-Evident Green Ledger</span>
          </div>
          <div style={{ padding: "24px" }}>
            <strong style={{ font: "500 36px 'Fraunces', serif", color: "#9c3b22", display: "block" }}>DPP</strong>
            <span style={{ fontSize: "13px", color: "#4b5850" }}>Environmental records and provenance</span>
          </div>
        </div>
      </section>

      {/* The Tiruppur Story */}
      <section
        style={{
          background: "#ffffff",
          borderTop: "1px solid #e5e0d3",
          borderBottom: "1px solid #e5e0d3",
          padding: "72px 24px",
        }}
      >
        <div style={{ maxWidth: "1080px", margin: "0 auto" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "56px", alignItems: "center" }}>
            <div>
              <h2
                style={{
                  font: "500 36px 'Fraunces', serif",
                  color: "#17251e",
                  margin: "0 0 18px",
                  letterSpacing: "-0.02em",
                }}
              >
                The Dollar City&rsquo;s Environmental Challenge & Vision
              </h2>
              <p style={{ fontSize: "15px", lineHeight: 1.7, color: "#4b5850", marginBottom: "16px" }}>
                Known worldwide as the <strong>Dollar City</strong>, Tiruppur produces over 90% of India&rsquo;s cotton knitwear exports. However, rapid growth along the Noyyal River basin created severe stress on local water resources, leading to strict Zero Liquid Discharge (ZLD) mandates and Central Ground Water Board (CGWB) extraction monitoring.
              </p>
              <p style={{ fontSize: "15px", lineHeight: 1.7, color: "#4b5850", marginBottom: "0" }}>
                NoyyalSense supports environmental risk assessment by bringing together simulated readings, modeled analysis, and traceable records. Inference outputs can help guide investigation; confidence and evidence availability depend on input quality and validation. <strong>Digital Product Passports (DPP)</strong> organize environmental records and their provenance for review, but do not independently establish compliance or prove environmental stewardship.
              </p>
            </div>

            <div
              style={{
                background: "linear-gradient(135deg, #183a53 0%, #347066 100%)",
                borderRadius: "16px",
                padding: "36px",
                color: "#ffffff",
                boxShadow: "0 20px 40px rgba(24, 58, 83, 0.15)",
              }}
            >
              <h3 style={{ font: "500 24px 'Fraunces', serif", margin: "0 0 16px", color: "#ffffff" }}>
                How NoyyalSense Drives Tiruppur&rsquo;s Growth:
              </h3>
              <ul style={{ paddingLeft: "20px", margin: 0, fontSize: "14.5px", lineHeight: 1.8 }}>
                <li style={{ marginBottom: "10px" }}>
                  <strong>Environmental Record Access:</strong> Public QR codes let buyers review available product records and their verification status.
                </li>
                <li style={{ marginBottom: "10px" }}>
                  <strong>Decision Support:</strong> Inference compares submitted or simulated readings with modeled baselines to help prioritize investigation. Results are assessments, not proof of a discharge or a basis for automatic penalties.
                </li>
                <li style={{ marginBottom: "10px" }}>
                  <strong>Groundwater Assessment:</strong> FIRKA-level assessments compare reported extraction and recharge information to describe groundwater stress; they do not represent live well telemetry.
                </li>
                <li>
                  <strong>Democratized Citizen Action:</strong> Enables public pollution reporting with transparent status tracking.
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* 4 Core Pillars Grid */}
      <section
        style={{
          maxWidth: "1080px",
          margin: "0 auto",
          padding: "80px 24px",
        }}
      >
        <div style={{ textAlign: "center", maxWidth: "640px", margin: "0 auto 56px" }}>
          <h2 style={{ font: "500 38px 'Fraunces', serif", color: "#17251e", margin: "0 0 12px" }}>
            The Four Core Pillars of NoyyalSense
          </h2>
          <p style={{ fontSize: "15.5px", color: "#4b5850" }}>
            An integrated, multi-tenant platform serving every stakeholder in Tiruppur&rsquo;s water ecosystem.
          </p>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "24px" }}>
          {/* Pillar 1 */}
          <div
            style={{
              background: "#f6f3ea",
              border: "1px solid #d8d0bc",
              borderRadius: "12px",
              padding: "32px",
            }}
          >
            <div
              style={{
                width: "42px",
                height: "42px",
                borderRadius: "10px",
                background: "#2b3a67",
                color: "#ffffff",
                display: "grid",
                placeItems: "center",
                fontSize: "20px",
                marginBottom: "20px",
              }}
            >
              🌊
            </div>
            <h3 style={{ font: "500 22px 'Fraunces', serif", color: "#17251e", margin: "0 0 10px" }}>
              1. Sensor Reading Analysis
            </h3>
            <p style={{ fontSize: "14px", lineHeight: 1.65, color: "#4b5850", margin: 0 }}>
              Supports analysis of pH, Electrical Conductivity (EC), Turbidity, and Flow. No live sensors are connected today, so demonstrations use simulated readings. Inference evaluates input patterns and categorizes outputs as <strong>Investigate</strong>, <strong>Normal</strong>, or <strong>Abstain</strong>; modeled assessments are distinct from measured observations.
            </p>
          </div>

          {/* Pillar 2 */}
          <div
            style={{
              background: "#f6f3ea",
              border: "1px solid #d8d0bc",
              borderRadius: "12px",
              padding: "32px",
            }}
          >
            <div
              style={{
                width: "42px",
                height: "42px",
                borderRadius: "10px",
                background: "#3e6b63",
                color: "#ffffff",
                display: "grid",
                placeItems: "center",
                fontSize: "20px",
                marginBottom: "20px",
              }}
            >
              📜
            </div>
            <h3 style={{ font: "500 22px 'Fraunces', serif", color: "#17251e", margin: "0 0 10px" }}>
              2. Cryptographic Green Ledger
            </h3>
            <p style={{ fontSize: "14px", lineHeight: 1.65, color: "#4b5850", margin: 0 }}>
              Records submitted sensor logs, inference outputs, and regulatory actions in a tamper-evident SHA-256 hash chain. Public Digital Product Passports (DPP) provide access to available records and passport verification status; the records do not independently certify environmental compliance.
            </p>
          </div>

          {/* Pillar 3 */}
          <div
            style={{
              background: "#f6f3ea",
              border: "1px solid #d8d0bc",
              borderRadius: "12px",
              padding: "32px",
            }}
          >
            <div
              style={{
                width: "42px",
                height: "42px",
                borderRadius: "10px",
                background: "#a8721c",
                color: "#ffffff",
                display: "grid",
                placeItems: "center",
                fontSize: "20px",
                marginBottom: "20px",
              }}
            >
              🌐
            </div>
            <h3 style={{ font: "500 22px 'Fraunces', serif", color: "#17251e", margin: "0 0 10px" }}>
              3. CGWB FIRKA Groundwater Modeling
            </h3>
            <p style={{ fontSize: "14px", lineHeight: 1.65, color: "#4b5850", margin: 0 }}>
              Summarizes annual recharge and extraction information for Tiruppur&rsquo;s 6 administrative FIRKAs. Categorizes groundwater stress levels into Safe, Semi-Critical, Critical, and Over-Exploited using the available assessment data.
            </p>
          </div>

          {/* Pillar 4 */}
          <div
            style={{
              background: "#f6f3ea",
              border: "1px solid #d8d0bc",
              borderRadius: "12px",
              padding: "32px",
            }}
          >
            <div
              style={{
                width: "42px",
                height: "42px",
                borderRadius: "10px",
                background: "#9c3b22",
                color: "#ffffff",
                display: "grid",
                placeItems: "center",
                fontSize: "20px",
                marginBottom: "20px",
              }}
            >
              👥
            </div>
            <h3 style={{ font: "500 22px 'Fraunces', serif", color: "#17251e", margin: "0 0 10px" }}>
              4. Multi-Tenant Role-Based Access
            </h3>
            <p style={{ fontSize: "14px", lineHeight: 1.65, color: "#4b5850", margin: 0 }}>
              Tailored dashboards for Admin, Regulator, Industry Unit, Groundwater Officer, and Citizen. Features a public citizen portal for geo-referenced pollution incident reports.
            </p>
          </div>
        </div>
      </section>

      {/* Academic & Professor Demonstration Section */}
      <section
        style={{
          background: "#ffffff",
          borderTop: "1px solid #e5e0d3",
          borderBottom: "1px solid #e5e0d3",
          padding: "64px 24px",
        }}
      >
        <div style={{ maxWidth: "1080px", margin: "0 auto" }}>
          <div
            style={{
              background: "#f6f3ea",
              border: "1.5px solid #3e6b63",
              borderRadius: "16px",
              padding: "36px",
            }}
          >
            <span
              style={{
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: "11px",
                fontWeight: 700,
                letterSpacing: "1.5px",
                color: "#3e6b63",
                textTransform: "uppercase",
              }}
            >
              ACADEMIC DEMONSTRATION
            </span>
            <h2
              style={{
                font: "500 30px 'Fraunces', serif",
                color: "#17251e",
                margin: "8px 0 14px",
              }}
            >
              Standalone Physics River & Sensor CLI Simulator
            </h2>
            <p style={{ fontSize: "15px", lineHeight: 1.65, color: "#4b5850", marginBottom: "20px" }}>
              Demonstrate 1D Advection-Dispersion mass transport physics, downstream chemical plume arrival times, and Bayesian probability calculations using simulated inputs in a terminal exercise for academic evaluation. These outputs are illustrative, not measured plume observations.
            </p>

            <div
              style={{
                background: "#18181b",
                color: "#22c55e",
                padding: "16px 20px",
                borderRadius: "8px",
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: "13.5px",
                marginBottom: "20px",
                boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
              }}
            >
              <span style={{ color: "#71717a" }}># Run interactive CLI simulator in repository terminal:</span>
              <br />
              <span style={{ color: "#818cf8", fontWeight: 700 }}>$</span> node scripts/live-sensor-physics-simulator.js
            </div>

            <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
              <a
                href="https://github.com/THISHA-SAMPATH/smart-tiruppur/blob/main/SIMULATION_GUIDE.md"
                target="_blank"
                rel="noreferrer"
                style={{
                  background: "#1f2a24",
                  color: "#ffffff",
                  padding: "10px 20px",
                  borderRadius: "8px",
                  textDecoration: "none",
                  fontWeight: 600,
                  fontSize: "13.5px",
                }}
              >
                📄 View Academic Transport Math Blueprint (SIMULATION_GUIDE.md) ↗
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Footer CTA */}
      <footer
        style={{
          background: "#1f2a24",
          color: "#eee9dc",
          padding: "64px 24px",
          textAlign: "center",
        }}
      >
        <div style={{ maxWidth: "600px", margin: "0 auto" }}>
          <h2 style={{ font: "500 32px 'Fraunces', serif", margin: "0 0 14px", color: "#ffffff" }}>
            Ready to Explore Smart Tiruppur?
          </h2>
          <p style={{ fontSize: "15px", color: "#a3b0a8", marginBottom: "28px" }}>
            Access role-based workspaces, explore GIS maps, and review ledger integrity and verification status.
          </p>

          <div style={{ display: "flex", justifyContent: "center", gap: "14px", flexWrap: "wrap" }}>
            <Link
              href="/login"
              style={{
                background: "#3e6b63",
                color: "#ffffff",
                padding: "12px 24px",
                borderRadius: "999px",
                textDecoration: "none",
                fontWeight: 600,
                fontSize: "14px",
              }}
            >
              Go to Login Portal →
            </Link>
            <a
              href="/3d"
              style={{
                background: "#ffffff",
                color: "#1f2a24",
                padding: "12px 24px",
                borderRadius: "999px",
                textDecoration: "none",
                fontWeight: 600,
                fontSize: "14px",
              }}
            >
              Open the 3D Model
            </a>
            <Link
              href="/map"
              style={{
                background: "transparent",
                color: "#eee9dc",
                border: "1px solid #4b5850",
                padding: "12px 24px",
                borderRadius: "999px",
                textDecoration: "none",
                fontWeight: 600,
                fontSize: "14px",
              }}
            >
              View City GIS Map
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
