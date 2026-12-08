"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import backdropImg from "@/public/noyyal_green_landscape_backdrop.jpg";
import { useAuth } from "@/components/AuthProvider";

export interface AuthApiPayload {
  success?: boolean;
  error?: string;
  user?: {
    role?: string;
  };
}

/**
 * Safely parses JSON from auth API responses so HTML proxy errors or empty
 * responses produce an actionable HTTP error instead of a generic network error.
 */
export async function parseAuthApiResponse(
  res: Response,
  fallbackLabel: string,
): Promise<{ ok: boolean; error: string | null; data: AuthApiPayload | null }> {
  let data: AuthApiPayload | null = null;
  try {
    data = (await res.json()) as AuthApiPayload;
  } catch {
    data = null;
  }

  if (!res.ok || !data?.success) {
    const error =
      data?.error ||
      (res.status >= 500
        ? `${fallbackLabel} service is temporarily unavailable (${res.status}). Please try again later.`
        : `${fallbackLabel} failed (${res.status}). Please try again.`);
    return { ok: false, error, data };
  }

  return { ok: true, error: null, data };
}

export function getWorkspacePathForRole(role: string | undefined): string {
  switch (role) {
    case "ADMIN":
      return "/admin";
    case "REGULATOR":
      return "/regulator";
    case "INDUSTRY":
      return "/industry";
    case "GROUNDWATER_OFFICER":
      return "/groundwater";
    case "CITIZEN":
      return "/citizen";
    default:
      return "/";
  }
}

export default function AuthCardShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { user: currentUser, logout } = useAuth();

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: "100vw",
        height: "100vh",
        zIndex: 9999,
        overflowY: "auto",
        backgroundColor: "#faf9f6",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
        color: "#18181b",
        boxSizing: "border-box",
      }}
    >
      {/* Dedicated Landscape Graphic Pinned to Full Viewport */}
      <div
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          width: "100vw",
          height: "100vh",
          pointerEvents: "none",
          zIndex: 0,
          overflow: "hidden",
          background: `url(${backdropImg.src}) no-repeat bottom center / cover`,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={backdropImg.src}
          alt="Green Landscape Backdrop"
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: "bottom center",
            display: "block",
          }}
        />
      </div>

      {/* Main Page Layout Container */}
      <div
        style={{
          position: "relative",
          zIndex: 1,
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          boxSizing: "border-box",
        }}
      >
        {/* Header Navigation floating over backdrop */}
        <header
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "16px 20px",
            width: "100%",
            position: "relative",
            zIndex: 30,
            boxSizing: "border-box",
            flexWrap: "wrap",
            gap: "12px",
          }}
        >
          <Link
            href="/about"
            style={{
              textDecoration: "none",
              display: "flex",
              flexDirection: "column",
              gap: "2px",
              position: "relative",
              zIndex: 30,
              cursor: "pointer",
            }}
          >
            <div
              style={{
                fontWeight: 700,
                fontSize: "15px",
                color: "#18181b",
                letterSpacing: "-0.02em",
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <span>Tiruppur</span>
              <span
                style={{
                  fontSize: "10px",
                  padding: "2px 7px",
                  borderRadius: "999px",
                  background: "#e0f2fe",
                  color: "#0369a1",
                  fontWeight: 600,
                  letterSpacing: "0.04em",
                }}
              >
                SMART CITY
              </span>
            </div>
            <span style={{ fontSize: "11px", color: "#71717a", fontWeight: 400 }}>
              Noyyal River Basin Environmental Intelligence
            </span>
          </Link>

          <Link
            href="/about"
            style={{
              fontSize: "13px",
              color: "#18181b",
              textDecoration: "none",
              fontWeight: 600,
              padding: "6px 14px",
              borderRadius: "999px",
              border: "1px solid #e4e4e7",
              background: "#ffffff",
              boxShadow: "0 1px 3px rgba(0, 0, 0, 0.04)",
              transition: "all 0.15s ease",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              position: "relative",
              zIndex: 30,
              cursor: "pointer",
              marginLeft: "auto",
            }}
          >
            <span>About</span>
            <span style={{ fontSize: "12px", opacity: 0.6 }}>→</span>
          </Link>
        </header>

        {/* Main Centered Card */}
        <main
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            padding: "16px 14px 40px",
            flex: 1,
          }}
        >
          <div
            style={{
              background: "#ffffff",
              borderRadius: "20px",
              boxShadow: "0 20px 50px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.04)",
              border: "1px solid rgba(0, 0, 0, 0.06)",
              width: "100%",
              maxWidth: "410px",
              padding: "28px 20px 24px",
              boxSizing: "border-box",
            }}
          >
            {currentUser ? (
              <div style={{ textAlign: "center", padding: "10px 4px" }}>
                <div
                  style={{
                    display: "inline-block",
                    padding: "4px 12px",
                    borderRadius: "999px",
                    background: "#dcfce7",
                    color: "#15803d",
                    fontSize: "12px",
                    fontWeight: 600,
                    marginBottom: "16px",
                  }}
                >
                  ✓ Active Session Detected
                </div>

                <h2
                  style={{
                    fontSize: "22px",
                    fontFamily: "'Fraunces', Georgia, serif",
                    fontWeight: 500,
                    margin: "0 0 6px",
                    color: "#18181b",
                  }}
                >
                  Welcome back, {currentUser.name}
                </h2>
                <p
                  style={{
                    fontSize: "13.5px",
                    color: "#71717a",
                    margin: "0 0 24px",
                  }}
                >
                  Signed in as <strong style={{ color: "#18181b" }}>{currentUser.email}</strong> ({currentUser.role})
                </p>

                <button
                  type="button"
                  onClick={() => router.push(getWorkspacePathForRole(currentUser.role))}
                  style={{
                    width: "100%",
                    height: "46px",
                    borderRadius: "12px",
                    border: "none",
                    background: "linear-gradient(135deg, #18181b 0%, #27272a 100%)",
                    color: "#ffffff",
                    fontWeight: 600,
                    fontSize: "14px",
                    cursor: "pointer",
                    boxShadow: "0 4px 14px rgba(0, 0, 0, 0.15)",
                    transition: "all 0.15s ease",
                    marginBottom: "12px",
                  }}
                >
                  Continue to {currentUser.role} Workspace →
                </button>

                <button
                  type="button"
                  onClick={() => void logout()}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#71717a",
                    fontSize: "13px",
                    fontWeight: 500,
                    cursor: "pointer",
                    padding: "8px",
                    textDecoration: "underline",
                  }}
                >
                  Sign in as a different account
                </button>
              </div>
            ) : (
              children
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
