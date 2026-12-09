"use client";

import type { DppResponse, LedgerUnit } from "@/lib/types";
import QrCodeDisplay from "@/components/QrCodeDisplay";
import DppComplianceSummary from "@/components/DppComplianceSummary";

interface DppCertificateModalProps {
  isOpen: boolean;
  onClose: () => void;
  unit: LedgerUnit | null;
  dpp: DppResponse | null;
  isFallback?: boolean;
  isVerified?: boolean;
}

export default function DppCertificateModal({
  isOpen,
  onClose,
  unit,
  dpp,
  isFallback = false,
  isVerified = false,
}: DppCertificateModalProps) {
  if (!isOpen || !unit || !dpp) return null;

  const effectiveFallback = Boolean(isFallback || dpp.is_fallback);
  const effectiveVerified = Boolean(isVerified && !effectiveFallback);

  const handlePrint = () => {
    window.print();
  };

  const verificationHash =
    dpp.verification_id || `vrf_${unit.unit_id}_${Date.now().toString(16)}`;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.8)",
        backdropFilter: "blur(8px)",
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "20px",
        overflowY: "auto",
      }}
    >
      <div
        style={{
          maxWidth: "750px",
          width: "100%",
          background: "#ffffff",
          color: "#1a1a1a",
          borderRadius: "12px",
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
          padding: "36px",
          fontFamily: "'Inter', sans-serif",
          position: "relative",
        }}
        id="printable-dpp-certificate"
      >
        {/* Modal Action Bar (Hidden on print) */}
        <div
          className="no-print"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "24px",
            borderBottom: "1px solid #e5e7eb",
            paddingBottom: "16px",
          }}
        >
          <span style={{ fontSize: "14px", fontWeight: 600, color: effectiveFallback ? "#b45309" : "#4f46e5" }}>
            {effectiveFallback
              ? "📄 Offline DPP Preview Document (Illustrative Demo Data)"
              : effectiveVerified
                ? "✓ Digital Product Passport Summary"
                : "📄 Facility DPP Catalog Preview (Not Individually Verified)"}
          </span>
          <div style={{ display: "flex", gap: "12px" }}>
            <button
              onClick={handlePrint}
              style={{
                background: "#4f46e5",
                color: "#fff",
                border: "none",
                borderRadius: "6px",
                padding: "8px 16px",
                fontSize: "14px",
                fontWeight: 600,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              🖨️ Print / Save PDF
            </button>
            <button
              onClick={onClose}
              style={{
                background: "#f3f4f6",
                color: "#374151",
                border: "none",
                borderRadius: "6px",
                padding: "8px 14px",
                fontSize: "14px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Close
            </button>
          </div>
        </div>

        {/* Official Certificate Layout */}
        <div
          style={{
            border: "3px double #374151",
            padding: "28px",
            borderRadius: "8px",
            background: "#fafafa",
          }}
        >
          {/* Header */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              borderBottom: "2px solid #111827",
              paddingBottom: "16px",
              marginBottom: "20px",
            }}
          >
            <div>
              <div
                style={{
                  fontSize: "11px",
                  fontWeight: 700,
                  letterSpacing: "1.5px",
                  color: "#4f46e5",
                  textTransform: "uppercase",
                }}
              >
                NOYYALSENSE GREEN LEDGER AUTHORITY
              </div>
              <h1
                style={{
                  fontSize: "22px",
                  fontWeight: 800,
                  margin: "4px 0 2px",
                  color: "#111827",
                }}
              >
                {effectiveFallback
                  ? "OFFLINE DPP PREVIEW (UNVERIFIED)"
                  : effectiveVerified
                    ? "DPP VERIFICATION SUMMARY"
                    : "FACILITY DPP CATALOG PREVIEW"}
              </h1>
              <p style={{ margin: 0, fontSize: "12px", color: "#6b7280" }}>
                Zero Liquid Discharge & Sustainable Garment Provenance
              </p>
            </div>
            <div style={{ textAlign: "right" }}>
              <div
                style={{
                  display: "inline-block",
                  padding: "4px 10px",
                  background: effectiveFallback
                    ? "#fef3c7"
                    : effectiveVerified
                      ? "#dcfce7"
                      : "#f1f5f9",
                  color: effectiveFallback
                    ? "#92400e"
                    : effectiveVerified
                      ? "#166534"
                      : "#334155",
                  fontSize: "12px",
                  fontWeight: 700,
                  borderRadius: "4px",
                  border: effectiveFallback
                    ? "1px solid #fcd34d"
                    : effectiveVerified
                      ? "1px solid #86efac"
                      : "1px solid #cbd5e1",
                }}
              >
                {effectiveFallback
                  ? "⚠ OFFLINE PREVIEW — UNVERIFIED"
                  : effectiveVerified
                    ? "✓ LIVE LEDGER VERIFIED"
                    : "CATALOG PREVIEW — NOT INDIVIDUALLY VERIFIED"}
              </div>
              <p
                style={{
                  margin: "6px 0 0",
                  fontSize: "11px",
                  fontFamily: "monospace",
                  color: "#4b5563",
                }}
              >
                ID: {verificationHash}
              </p>
            </div>
          </div>

          {effectiveFallback && (
            <div
              style={{
                background: "#fffbeb",
                border: "1px solid #fcd34d",
                color: "#92400e",
                borderRadius: "6px",
                padding: "10px 12px",
                fontSize: "12px",
                fontWeight: 600,
                marginBottom: "16px",
              }}
            >
              Offline / Fallback Preview: Live ledger verification is unavailable or cached data is shown. This preview is not proof of compliance or passport authenticity.
            </div>
          )}

          {/* Facility Profile */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "2fr 1fr",
              gap: "20px",
              marginBottom: "20px",
              background: "#ffffff",
              padding: "16px",
              borderRadius: "6px",
              border: "1px solid #e5e7eb",
            }}
          >
            <div>
              <p
                style={{
                  fontSize: "11px",
                  textTransform: "uppercase",
                  color: "#6b7280",
                  fontWeight: 700,
                  margin: "0 0 4px",
                }}
              >
                Manufacturing Facility
              </p>
              <h2 style={{ fontSize: "18px", margin: 0, color: "#111827" }}>
                {unit.name}
              </h2>
              <p
                style={{
                  fontSize: "12px",
                  color: "#4b5563",
                  margin: "4px 0 0",
                  fontFamily: "monospace",
                }}
              >
                Facility ID: {unit.unit_id} | Location: Tiruppur Industrial Cluster
              </p>
            </div>
            <div style={{ textAlign: "right", display: "flex", alignItems: "center", gap: "14px", justifyContent: "flex-end" }}>
              <QrCodeDisplay
                value={`/verify?verification_id=${verificationHash}`}
                size={54}
                title={
                  effectiveFallback
                    ? `Offline Preview QR (Unverified): ${verificationHash}`
                    : `Passport QR: ${verificationHash}`
                }
              />
              <div>
                <p
                  style={{
                    fontSize: "11px",
                    textTransform: "uppercase",
                    color: "#6b7280",
                    fontWeight: 700,
                    margin: "0 0 4px",
                  }}
                >
                  Issue Date
                </p>
                <p style={{ fontSize: "14px", fontWeight: 600, margin: 0, color: "#111827" }}>
                  {new Date(dpp.issue_date || Date.now()).toLocaleDateString("en-US", {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                  })}
                </p>
              </div>
            </div>
          </div>

          {/* Sustainability Key Metrics Grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, 1fr)",
              gap: "12px",
              marginBottom: "20px",
            }}
          >
            <div
              style={{
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                padding: "12px",
                borderRadius: "6px",
              }}
            >
              <span style={{ fontSize: "11px", color: "#166534", fontWeight: 700 }}>
                WATER RECYCLING (ZLD)
              </span>
              <p
                style={{
                  fontSize: "22px",
                  fontWeight: 800,
                  color: "#15803d",
                  margin: "4px 0 0",
                }}
              >
                {dpp.reuse_and_energy.reuse_percentage}%
              </p>
              <span style={{ fontSize: "10px", color: "#166534" }}>
                {effectiveFallback
                  ? "Illustrative Demo Data — Not Certified"
                  : `CETP / ZLD: ${unit.cetp_zld_status || "Reported"}`}
              </span>
            </div>

            <div
              style={{
                background: "#eff6ff",
                border: "1px solid #bfdbfe",
                padding: "12px",
                borderRadius: "6px",
              }}
            >
              <span style={{ fontSize: "11px", color: "#1e40af", fontWeight: 700 }}>
                RENEWABLE ENERGY
              </span>
              <p
                style={{
                  fontSize: "22px",
                  fontWeight: 800,
                  color: "#1d4ed8",
                  margin: "4px 0 0",
                }}
              >
                {dpp.reuse_and_energy.renewable_energy_percentage}%
              </p>
              <span style={{ fontSize: "10px", color: "#1e40af" }}>
                {effectiveFallback ? "Illustrative Demo Data" : "Reported Solar & Wind Share"}
              </span>
            </div>

            <div
              style={{
                background: "#fefce8",
                border: "1px solid #fef08a",
                padding: "12px",
                borderRadius: "6px",
              }}
            >
              <span style={{ fontSize: "11px", color: "#854d0e", fontWeight: 700 }}>
                CARBON FOOTPRINT
              </span>
              <p
                style={{
                  fontSize: "22px",
                  fontWeight: 800,
                  color: "#a16207",
                  margin: "4px 0 0",
                }}
              >
                1.42 <span style={{ fontSize: "12px" }}>kgCO₂e</span>
              </p>
              <span style={{ fontSize: "10px", color: "#854d0e" }}>
                {effectiveFallback
                  ? "Illustrative Demo Benchmark (Not Measured)"
                  : "Illustrative Cluster Benchmark"}
              </span>
            </div>
          </div>

          {/* Regulatory Clearance & Verification Status */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e5e7eb",
              borderRadius: "6px",
              padding: "16px",
              marginBottom: "20px",
            }}
          >
            <h4 style={{ margin: "0 0 8px", fontSize: "13px", color: "#111827" }}>
              Environmental Audit Summary
            </h4>
            <DppComplianceSummary
              dpp={dpp}
              stale={effectiveFallback}
              style={{ margin: 0, fontSize: "12px", color: "#4b5563" }}
            />
            <p style={{ margin: "8px 0 0", fontSize: "11px", color: "#4b5563" }}>
              {effectiveFallback
                ? "Catalog Certifications (Illustrative Demo Only): "
                : "Declared Catalog Certifications: "}
              <strong>
                {unit.certifications && unit.certifications.length > 0
                  ? unit.certifications.join(", ")
                  : "None listed"}
              </strong>
            </p>
            <div
              style={{
                marginTop: "12px",
                paddingTop: "10px",
                borderTop: "1px dashed #e5e7eb",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span style={{ fontSize: "11px", color: "#6b7280" }}>
                Noyyal River Baseline Status: <strong>{dpp.recent_environmental_evidence.status}</strong>
              </span>
              <span style={{ fontSize: "10px", fontFamily: "monospace", color: "#6b7280" }}>
                {effectiveFallback
                  ? "Offline Preview · Not Verified Against Ledger"
                  : effectiveVerified
                    ? "Live Ledger Check Passed · Chain Proof Not Verified Locally"
                    : "Catalog Preview · Verify Passport ID Online for Live Status"}
              </span>
            </div>
          </div>

          {/* Official Signatures & Seal */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-end",
              paddingTop: "16px",
              borderTop: "1px solid #d1d5db",
            }}
          >
            <div>
              <p style={{ fontSize: "10px", color: "#9ca3af", margin: 0 }}>
                {effectiveFallback
                  ? "ILLUSTRATIVE DEMO PREVIEW — NOT ISSUED BY LIVE GREEN LEDGER"
                  : effectiveVerified
                    ? "LIVE LEDGER RECORD — NOYYALSENSE GREEN LEDGER"
                    : "CATALOG PREVIEW — VERIFY PASSPORT ID ONLINE"}
              </p>
              <p style={{ fontSize: "11px", color: "#4b5563", margin: "2px 0 0", fontWeight: 600 }}>
                Tiruppur Water Stewardship & Regulatory Authority
              </p>
            </div>
            <div style={{ textAlign: "right" }}>
              <div
                style={{
                  width: "68px",
                  height: "68px",
                  border: `2px solid ${effectiveFallback ? "#d97706" : effectiveVerified ? "#059669" : "#64748b"}`,
                  borderRadius: "50%",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "9.5px",
                  fontWeight: 800,
                  color: effectiveFallback ? "#b45309" : effectiveVerified ? "#047857" : "#475569",
                  textAlign: "center",
                  transform: "rotate(-12deg)",
                }}
              >
                {effectiveFallback ? (
                  <>
                    OFFLINE
                    <br />
                    PREVIEW
                  </>
                ) : effectiveVerified ? (
                  <>
                    LEDGER
                    <br />
                    VERIFIED
                  </>
                ) : (
                  <>
                    DPP
                    <br />
                    PREVIEW
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
