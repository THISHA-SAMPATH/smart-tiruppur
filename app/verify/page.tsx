"use client";

import { Suspense, useEffect, useState, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { getVerify } from "@/lib/api";
import { createVerificationCoordinator, type VerificationCoordinator } from "@/lib/verify-state";
import type { VerificationOutcome } from "@/lib/types";
import VerifyOutcomeBanner from "@/components/VerifyOutcomeBanner";
import QrCameraScannerModal, { parseQrScannedCode } from "@/components/QrCameraScannerModal";
import QrCodeDisplay from "@/components/QrCodeDisplay";

type LangKey = "EN" | "DE" | "FR" | "IT" | "ES";

const langLabels: Record<LangKey, string> = {
  EN: "English (EN)",
  DE: "Deutsch (DE)",
  FR: "Français (FR)",
  IT: "Italiano (IT)",
  ES: "Español (ES)",
};

const translations: Record<
  LangKey,
  {
    breadcrumb: string;
    title: string;
    subtitle: string;
    actionCardTitle: string;
    passportPlaceholder: string;
    verifyBtn: string;
    scanCameraBtn: string;
    validStatus: string;
    invalidStatus: string;
    unverifiableStatus: string;
    hashLabel: string;
    issueDateLabel: string;
    scopeTitle: string;
    scopeNotice: string;
  }
> = {
  EN: {
    breadcrumb: "Compliance / Digital Product Passport",
    title: "DPP Verification",
    subtitle: "Verify an individual garment passport ID against the verification gateway.",
    actionCardTitle: "Verify Digital Product Passport",
    passportPlaceholder: "Passport ID / Hash (e.g. vrf_a1b2c3)",
    verifyBtn: "Verify",
    scanCameraBtn: "Scan QR",
    validStatus: "Valid DPP Passport",
    invalidStatus: "Not Valid / Unverified",
    unverifiableStatus: "Unverifiable / Service Unavailable",
    hashLabel: "Passport Verification ID",
    issueDateLabel: "Issue Date",
    scopeTitle: "Single-Passport Verification Scope",
    scopeNotice:
      "Public verification queries one passport ID at a time and returns only minimum verification metadata. Industrial facility directories and internal compliance ledgers are restricted to authenticated operational roles.",
  },
  DE: {
    breadcrumb: "Compliance / Digitaler Produktpass",
    title: "DPP-Überprüfung",
    subtitle: "Einen einzelnen Produktpass über das Verifizierungs-Gateway prüfen.",
    actionCardTitle: "Digitalen Produktpass überprüfen",
    passportPlaceholder: "Pass-ID / Hash (z.B. vrf_a1b2c3)",
    verifyBtn: "Überprüfen",
    scanCameraBtn: "QR Scannen",
    validStatus: "Gültiger DPP-Pass",
    invalidStatus: "Ungültig / Nicht verifiziert",
    unverifiableStatus: "Nicht überprüfbar / Dienst nicht erreichbar",
    hashLabel: "Pass-Verifizierungs-ID",
    issueDateLabel: "Ausstellungsdatum",
    scopeTitle: "Prüfbereich (Einzelpass)",
    scopeNotice:
      "Die öffentliche Prüfung fragt jeweils genau eine Pass-ID ab und liefert nur minimale Prüfmetadaten. Betriebsverzeichnisse und interne Audit-Ledger sind autorisierten Rollen vorbehalten.",
  },
  FR: {
    breadcrumb: "Conformité / Passeport Numérique Produit",
    title: "Vérification DPP",
    subtitle: "Vérifier un identifiant de passeport textile via la passerelle de vérification.",
    actionCardTitle: "Vérifier le Passeport Numérique Produit",
    passportPlaceholder: "ID du passeport / Hash (ex: vrf_a1b2c3)",
    verifyBtn: "Vérifier",
    scanCameraBtn: "Scanner QR",
    validStatus: "Passeport DPP Valide",
    invalidStatus: "Invalide / Non vérifié",
    unverifiableStatus: "Invérifiable / Service indisponible",
    hashLabel: "ID de Vérification du Passeport",
    issueDateLabel: "Date d'Émission",
    scopeTitle: "Périmètre de Vérification Unitaire",
    scopeNotice:
      "La vérification publique interroge un seul identifiant à la fois et renvoie uniquement les métadonnées minimales requises. L'annuaire complet des usines reste réservé aux rôles habilités.",
  },
  IT: {
    breadcrumb: "Conformità / Passaporto Digitale del Prodotto",
    title: "Verifica DPP",
    subtitle: "Verifica un singolo ID passaporto tramite il gateway di verifica.",
    actionCardTitle: "Verifica Passaporto Digitale del Prodotto",
    passportPlaceholder: "ID Passaporto / Hash (es: vrf_a1b2c3)",
    verifyBtn: "Verifica",
    scanCameraBtn: "Scansiona QR",
    validStatus: "Passaporto DPP Valido",
    invalidStatus: "Non Valido / Non verificato",
    unverifiableStatus: "Non verificabile / Servizio non disponibile",
    hashLabel: "ID di Verifica del Passaporto",
    issueDateLabel: "Data di Emissione",
    scopeTitle: "Ambito Verifica Singola",
    scopeNotice:
      "La verifica pubblica interroga un ID passaporto alla volta e restituisce solo i metadati minimi di verifica. Gli elenchi completi degli impianti restano riservati ai ruoli autorizzati.",
  },
  ES: {
    breadcrumb: "Cumplimiento / Pasaporte Digital del Producto",
    title: "Verificación DPP",
    subtitle: "Verificar un identificador individual de pasaporte en la pasarela de verificación.",
    actionCardTitle: "Verificar Pasaporte Digital del Producto",
    passportPlaceholder: "ID de Pasaporte / Hash (ej. vrf_a1b2c3)",
    verifyBtn: "Verificar",
    scanCameraBtn: "Escanear QR",
    validStatus: "Pasaporte DPP Válido",
    invalidStatus: "No Válido / No verificado",
    unverifiableStatus: "No verificable / Servicio no disponible",
    hashLabel: "ID de Verificación del Pasaporte",
    issueDateLabel: "Fecha de Emisión",
    scopeTitle: "Alcance de Verificación Individual",
    scopeNotice:
      "La verificación pública consulta un único ID de pasaporte a la vez y devuelve solo metadatos mínimos. Los directorios industriales completos están restringidos a roles autorizados.",
  },
};

function BuyerView() {
  const searchParams = useSearchParams();
  const presetVerificationId = searchParams.get("verification_id");

  const [lang, setLang] = useState<LangKey>("EN");
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langDropdownRef = useRef<HTMLDivElement>(null);
  const t = translations[lang];

  const [verifyId, setVerifyId] = useState(presetVerificationId ?? "");
  const [verifyOutcome, setVerifyOutcome] = useState<VerificationOutcome | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);

  const verifyCoordinatorRef = useRef<VerificationCoordinator | null>(null);

  useEffect(() => {
    return () => {
      verifyCoordinatorRef.current?.cancel();
    };
  }, []);

  useEffect(() => {
    if (presetVerificationId) void handleVerify(presetVerificationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetVerificationId]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (langDropdownRef.current && !langDropdownRef.current.contains(event.target as Node)) {
        setLangMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  async function handleVerify(idOverride?: string) {
    const rawId = idOverride ?? verifyId;
    const cleanId = parseQrScannedCode(rawId);
    if (!cleanId) return;
    setVerifyId(cleanId);

    if (!verifyCoordinatorRef.current) {
      verifyCoordinatorRef.current = createVerificationCoordinator();
    }

    await verifyCoordinatorRef.current.run(cleanId, {
      onReset: () => {
        setVerifyOutcome(null);
        setIsVerifying(true);
      },
      onComplete: (result) => {
        setVerifyOutcome(result);
        setIsVerifying(false);
      },
      verifyFn: getVerify,
    });
  }

  const handleCameraScanSuccess = (scannedCode: string) => {
    const cleanId = parseQrScannedCode(scannedCode);
    setVerifyId(cleanId);
    void handleVerify(cleanId);
  };

  return (
    <div style={{ maxWidth: "1020px", margin: "0 auto", padding: "20px 28px 64px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          marginBottom: "20px",
          flexWrap: "wrap",
          gap: "12px",
        }}
      >
        <div>
          <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--teal)", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "4px" }}>
            {t.breadcrumb}
          </div>
          <h1 style={{ fontSize: "24px", fontWeight: 800, margin: "0 0 4px 0", letterSpacing: "-0.02em" }}>
            {t.title}
          </h1>
          <p className="muted small" style={{ margin: 0, fontSize: "13.5px" }}>
            {t.subtitle}
          </p>
        </div>

        <div style={{ position: "relative" }} ref={langDropdownRef}>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setLangMenuOpen(!langMenuOpen)}
            style={{
              padding: "6px 12px",
              fontSize: "12.5px",
              fontWeight: 600,
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--hairline)",
              display: "flex",
              alignItems: "center",
              gap: "6px",
              background: "#ffffff",
            }}
          >
            <span>🌐 {lang}</span>
            <span style={{ fontSize: "10px", color: "var(--ink-soft)" }}>▾</span>
          </button>

          {langMenuOpen && (
            <div
              style={{
                position: "absolute",
                right: 0,
                top: "calc(100% + 4px)",
                background: "#ffffff",
                border: "1px solid var(--hairline)",
                borderRadius: "var(--radius-sm)",
                boxShadow: "0 10px 25px -5px rgba(15, 23, 42, 0.1)",
                padding: "4px",
                zIndex: 100,
                minWidth: "150px",
                display: "flex",
                flexDirection: "column",
                gap: "2px",
              }}
            >
              {(["EN", "DE", "FR", "IT", "ES"] as LangKey[]).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => {
                    setLang(l);
                    setLangMenuOpen(false);
                  }}
                  style={{
                    textAlign: "left",
                    padding: "6px 10px",
                    fontSize: "12px",
                    fontWeight: lang === l ? 700 : 400,
                    background: lang === l ? "var(--teal-soft)" : "transparent",
                    color: lang === l ? "var(--teal)" : "var(--ink)",
                    border: "none",
                    borderRadius: "4px",
                    cursor: "pointer",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <span>{langLabels[l]}</span>
                  {lang === l && <span style={{ fontSize: "10px" }}>✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <section
        className="card"
        style={{
          padding: "16px 20px",
          marginBottom: "20px",
          borderRadius: "var(--radius-md)",
          boxShadow: "var(--shadow-sm)",
        }}
      >
        <div style={{ fontSize: "12.5px", fontWeight: 700, color: "var(--ink)", marginBottom: "8px" }}>
          {t.actionCardTitle}
        </div>
        <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
          <input
            value={verifyId}
            onChange={(e) => setVerifyId(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleVerify();
            }}
            placeholder={t.passportPlaceholder}
            style={{
              flex: 1,
              minWidth: "240px",
              padding: "8px 12px",
              fontSize: "13px",
              border: "1px solid var(--hairline)",
              borderRadius: "var(--radius-sm)",
              background: "var(--paper)",
              outline: "none",
            }}
          />
          <button
            className="btn"
            onClick={() => handleVerify()}
            disabled={isVerifying}
            style={{ padding: "8px 18px", fontSize: "13px", background: "var(--teal)" }}
          >
            {isVerifying ? "Verifying..." : t.verifyBtn}
          </button>
          <button
            className="btn-ghost"
            onClick={() => setIsCameraOpen(true)}
            style={{
              padding: "8px 14px",
              fontSize: "13px",
              border: "1px solid var(--hairline)",
              color: "var(--ink)",
              fontWeight: 600,
            }}
          >
            📷 {t.scanCameraBtn}
          </button>
        </div>

        {verifyOutcome && (
          <VerifyOutcomeBanner
            outcome={verifyOutcome}
            labels={{
              validStatus: t.validStatus,
              invalidStatus: t.invalidStatus,
              unverifiableStatus: t.unverifiableStatus,
            }}
          />
        )}
      </section>

      {verifyOutcome?.status === "VERIFIED" && verifyOutcome.data && (
        <section className="card" style={{ padding: "20px 24px", marginBottom: "20px", borderRadius: "var(--radius-md)" }}>
          <div style={{ display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap" }}>
            <QrCodeDisplay
              value={`/verify?verification_id=${encodeURIComponent(verifyOutcome.data.verification_id)}`}
              size={84}
              title={`Verified DPP Passport: ${verifyOutcome.data.verification_id}`}
              showDownload
            />
            <div style={{ flex: 1, minWidth: "220px", fontSize: "13px" }}>
              <div className="small muted" style={{ fontWeight: 600 }}>{t.hashLabel}</div>
              <div className="mono" style={{ fontWeight: 700, color: "var(--teal)", fontSize: "14px", marginTop: "2px" }}>
                {verifyOutcome.data.verification_id}
              </div>
              <div style={{ marginTop: "6px" }}>
                Unit: <strong className="mono">{verifyOutcome.data.unit_id}</strong> · Compliance:{" "}
                <strong>{verifyOutcome.data.compliance_status}</strong>
              </div>
              <div className="small muted" style={{ marginTop: "4px" }}>
                {t.issueDateLabel}:{" "}
                <strong>
                  {new Date(verifyOutcome.data.issue_date).toLocaleDateString("en-GB", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}
                </strong>{" "}
                · Upstream verification response matched (external assertion; no local signature verification performed).
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="card" style={{ padding: "18px 20px", borderRadius: "var(--radius-md)" }}>
        <h3 style={{ fontSize: "14px", fontWeight: 700, margin: "0 0 6px 0", color: "var(--ink)" }}>
          {t.scopeTitle}
        </h3>
        <p className="muted small" style={{ margin: 0, lineHeight: 1.55 }}>
          {t.scopeNotice}
        </p>
      </section>

      <QrCameraScannerModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onScanSuccess={handleCameraScanSuccess}
      />
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense fallback={<div style={{ padding: "28px" }} className="muted small">Loading verification engine…</div>}>
      <BuyerView />
    </Suspense>
  );
}
