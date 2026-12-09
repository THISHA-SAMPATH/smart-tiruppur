import type { DppResponse, LedgerUnit } from "@/lib/types";
import QrCodeDisplay from "@/components/QrCodeDisplay";
import DppComplianceSummary from "@/components/DppComplianceSummary";

export interface DppDetailsLabels {
  exportPdfBtn: string;
  hashLabel: string;
  issueDateLabel: string;
  esgTitle: string;
  carbonFootprint: string;
  waterRecycling: string;
  renewableEnergy: string;
  chemicalCompliance: string;
  lifecycleTitle: string;
  stage1: string;
  stage2: string;
  stage3: string;
  stage4: string;
  stage5: string;
}

export default function DppDetailsPanel({
  selected,
  dpp,
  isFallbackDpp,
  isLiveVerifiedForSelected,
  onOpenCertificate,
  labels,
}: {
  selected: LedgerUnit;
  dpp: DppResponse;
  isFallbackDpp: boolean;
  isLiveVerifiedForSelected: boolean;
  onOpenCertificate: () => void;
  labels: DppDetailsLabels;
}) {
  const lifecycleStages = isFallbackDpp
    ? [
        {
          step: 1,
          title: labels.stage1,
          desc: "Illustrative cotton yarn supply-chain stage (demo data).",
          date: "Stage 1 — Illustrative Demo",
        },
        {
          step: 2,
          title: labels.stage2,
          desc: `Illustrative ZLD profile for ${selected.name} (${dpp.reuse_and_energy.reuse_percentage}% demo water reuse).`,
          date: "Stage 2 — Offline Preview",
        },
        {
          step: 3,
          title: labels.stage3,
          desc: `Illustrative baseline status: ${dpp.recent_environmental_evidence.status} (not live telemetry).`,
          date: "Stage 3 — Offline Preview",
        },
        {
          step: 4,
          title: labels.stage4,
          desc: `Offline preview reference ID (${dpp.verification_id.slice(0, 16)}...) — not verified against live Green Ledger.`,
          date: "Stage 4 — Offline Preview",
        },
        {
          step: 5,
          title: labels.stage5,
          desc: "Offline preview only — not independently verified and not valid for customs clearance.",
          date: "Stage 5 — Not Verified",
        },
      ]
    : [
        {
          step: 1,
          title: labels.stage1,
          desc: "Tiruppur cluster yarn sourcing stage (illustrative lifecycle step).",
          date: "Stage 1 — Baseline",
        },
        {
          step: 2,
          title: labels.stage2,
          desc: `Reported ZLD processing at ${selected.name} (${dpp.reuse_and_energy.reuse_percentage}% water recycling).`,
          date: isLiveVerifiedForSelected ? "Stage 2 — Catalog Listed" : "Stage 2 — Catalog Preview",
        },
        {
          step: 3,
          title: labels.stage3,
          desc: `Latest recorded evidence status: ${dpp.recent_environmental_evidence.status}.`,
          date: "Stage 3 — Evidence Status",
        },
        {
          step: 4,
          title: labels.stage4,
          desc: `Ledger passport reference ID: ${dpp.verification_id.slice(0, 16)}...`,
          date: isLiveVerifiedForSelected ? "Stage 4 — Ledger Matched" : "Stage 4 — Catalog ID",
        },
        {
          step: 5,
          title: labels.stage5,
          desc: isLiveVerifiedForSelected
            ? "Live ledger verification passed for this passport ID."
            : "Not independently verified — submit a passport ID above to verify against the live ledger.",
          date: isLiveVerifiedForSelected ? "Stage 5 — Live Verified" : "Stage 5 — Preview Only",
        },
      ];

  return (
    <>
      <div className="card" style={{ padding: "20px 24px", borderRadius: "var(--radius-md)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "14px" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
              <span
                style={{
                  fontSize: "10.5px",
                  fontWeight: 800,
                  padding: "2px 8px",
                  borderRadius: "4px",
                  background: isFallbackDpp
                    ? "rgba(245, 158, 11, 0.15)"
                    : isLiveVerifiedForSelected
                      ? "rgba(16, 185, 129, 0.15)"
                      : "rgba(148, 163, 184, 0.16)",
                  color: isFallbackDpp
                    ? "#b45309"
                    : isLiveVerifiedForSelected
                      ? "#059669"
                      : "#334155",
                  border: isFallbackDpp
                    ? "1px solid rgba(245, 158, 11, 0.35)"
                    : isLiveVerifiedForSelected
                      ? "1px solid rgba(16, 185, 129, 0.3)"
                      : "1px solid rgba(148, 163, 184, 0.35)",
                  letterSpacing: "0.05em",
                }}
              >
                {isFallbackDpp
                  ? "⚠ OFFLINE PREVIEW — ILLUSTRATIVE DEMO DATA"
                  : isLiveVerifiedForSelected
                    ? "✓ LIVE LEDGER VERIFIED"
                    : "CATALOG PREVIEW — NOT INDIVIDUALLY VERIFIED"}
              </span>
              <span className="mono small muted" style={{ fontSize: "11.5px" }}>
                {selected.unit_id}
              </span>
            </div>

            <h2 style={{ fontSize: "22px", fontWeight: 800, margin: "2px 0 6px 0", color: "var(--ink)" }}>
              {selected.name}
            </h2>
            <DppComplianceSummary
              dpp={dpp}
              stale={isFallbackDpp}
              style={{ margin: 0, fontSize: "12.5px" }}
            />
          </div>

          <button
            className="btn"
            onClick={onOpenCertificate}
            style={{
              background: isFallbackDpp ? "#b45309" : "var(--teal)",
              color: "#ffffff",
              border: "none",
              padding: "8px 16px",
              fontSize: "12.5px",
              fontWeight: 600,
              borderRadius: "var(--radius-sm)",
            }}
          >
            📄 {isFallbackDpp ? "Preview Offline Certificate" : labels.exportPdfBtn}
          </button>
        </div>

        <div
          style={{
            display: "flex",
            gap: "16px",
            marginTop: "16px",
            alignItems: "center",
            background: "var(--paper)",
            padding: "12px 16px",
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--hairline)",
          }}
        >
          <QrCodeDisplay
            value={
              typeof window !== "undefined"
                ? `${window.location.origin}/verify?verification_id=${dpp.verification_id}`
                : `/verify?verification_id=${dpp.verification_id}`
            }
            size={76}
            title={`Garment DPP Passport: ${dpp.verification_id}`}
            showDownload
          />
          <div style={{ fontSize: "12px" }}>
            <div style={{ color: "var(--ink-soft)", fontWeight: 600 }}>{labels.hashLabel}</div>
            <div className="mono" style={{ fontWeight: 700, color: "var(--teal)", fontSize: "13px", marginTop: "2px" }}>
              {dpp.verification_id}
            </div>
            <div style={{ color: "var(--ink-soft)", marginTop: "4px" }}>
              {labels.issueDateLabel}:{" "}
              <strong>
                {new Date(dpp.issue_date || Date.now()).toLocaleDateString("en-GB", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })}
              </strong>
            </div>
          </div>
        </div>
      </div>

      <div className="card" style={{ padding: "20px 24px", borderRadius: "var(--radius-md)" }}>
        <h3 style={{ fontSize: "15px", fontWeight: 700, margin: "0 0 14px 0", color: "var(--ink)" }}>
          {labels.esgTitle}
        </h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "12px" }}>
          <div style={{ background: "var(--paper)", padding: "12px 14px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)" }}>
            <div className="small muted" style={{ fontSize: "11.5px", fontWeight: 600 }}>{labels.waterRecycling}</div>
            <div style={{ fontSize: "22px", fontWeight: 800, color: "#16a34a", marginTop: "4px" }}>
              {dpp.reuse_and_energy.reuse_percentage}%
            </div>
            <span className="small muted" style={{ fontSize: "10.5px" }}>
              {isFallbackDpp ? "Illustrative Demo Data" : "Reported ZLD Rate"}
            </span>
          </div>

          <div style={{ background: "var(--paper)", padding: "12px 14px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)" }}>
            <div className="small muted" style={{ fontSize: "11.5px", fontWeight: 600 }}>{labels.renewableEnergy}</div>
            <div style={{ fontSize: "22px", fontWeight: 800, color: "#2563eb", marginTop: "4px" }}>
              {dpp.reuse_and_energy.renewable_energy_percentage}%
            </div>
            <span className="small muted" style={{ fontSize: "10.5px" }}>
              {isFallbackDpp ? "Illustrative Demo Data" : "Reported Solar & Wind"}
            </span>
          </div>

          <div style={{ background: "var(--paper)", padding: "12px 14px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)" }}>
            <div className="small muted" style={{ fontSize: "11.5px", fontWeight: 600 }}>{labels.carbonFootprint}</div>
            <div style={{ fontSize: "22px", fontWeight: 800, color: "#d97706", marginTop: "4px" }}>
              1.42 <span style={{ fontSize: "12px" }}>kgCO₂e</span>
            </div>
            <span className="small muted" style={{ fontSize: "10.5px" }}>
              {isFallbackDpp ? "Illustrative Demo Benchmark (Not Measured)" : "Illustrative Cluster Benchmark"}
            </span>
          </div>

          <div style={{ background: "var(--paper)", padding: "12px 14px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)" }}>
            <div className="small muted" style={{ fontSize: "11.5px", fontWeight: 600 }}>{labels.chemicalCompliance}</div>
            <div
              style={{
                fontSize: "12.5px",
                fontWeight: 700,
                color: isFallbackDpp ? "#b45309" : isLiveVerifiedForSelected ? "#16a34a" : "#334155",
                marginTop: "6px",
              }}
            >
              {selected.certifications && selected.certifications.length > 0
                ? selected.certifications.join(", ")
                : "None listed"}
            </div>
            <span className="small muted" style={{ fontSize: "10.5px" }}>
              {isFallbackDpp
                ? "Illustrative Demo Data — Not Verified"
                : isLiveVerifiedForSelected
                  ? "Catalog Certifications Listed"
                  : "Not Independently Verified"}
            </span>
          </div>
        </div>
      </div>

      <div className="card" style={{ padding: "20px 24px", borderRadius: "var(--radius-md)" }}>
        <h3 style={{ fontSize: "15px", fontWeight: 700, margin: "0 0 16px 0", color: "var(--ink)" }}>
          {labels.lifecycleTitle}
        </h3>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", position: "relative", paddingLeft: "10px" }}>
          <div
            style={{
              position: "absolute",
              left: "19px",
              top: "10px",
              bottom: "10px",
              width: "2px",
              background: "var(--hairline)",
              zIndex: 0,
            }}
          />

          {lifecycleStages.map((s) => (
            <div key={s.step} style={{ display: "flex", gap: "12px", alignItems: "flex-start", position: "relative", zIndex: 1 }}>
              <div
                style={{
                  width: "22px",
                  height: "22px",
                  borderRadius: "50%",
                  background: "#ffffff",
                  border: "2px solid var(--teal)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "11px",
                  fontWeight: 700,
                  color: "var(--teal)",
                  flexShrink: 0,
                  marginTop: "2px",
                }}
              >
                {s.step}
              </div>
              <div style={{ background: "var(--paper)", padding: "8px 12px", borderRadius: "var(--radius-sm)", flex: 1, border: "1px solid var(--hairline)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "13px", fontWeight: 700, color: "var(--ink)" }}>{s.title}</span>
                  <span className="small muted" style={{ fontSize: "10.5px" }}>{s.date}</span>
                </div>
                <p className="small muted" style={{ margin: "2px 0 0", fontSize: "12px" }}>
                  {s.desc}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

