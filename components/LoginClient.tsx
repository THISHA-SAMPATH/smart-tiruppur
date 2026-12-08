"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { sanitizeCallbackUrl } from "@/lib/redirect";
import AuthCardShell, {
  getWorkspacePathForRole,
  parseAuthApiResponse,
} from "@/components/AuthCardShell";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = sanitizeCallbackUrl(searchParams.get("callbackUrl"));

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim()) {
      setError("Please enter your email address.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });

      const parsed = await parseAuthApiResponse(res, "Sign-in");
      if (!parsed.ok) {
        setError(parsed.error);
        setLoading(false);
        return;
      }

      const role = parsed.data?.user?.role;
      let targetPath = callbackUrl;

      if (callbackUrl === "/dashboard" || callbackUrl === "/") {
        targetPath = getWorkspacePathForRole(role);
      }

      router.push(targetPath);
      router.refresh();
    } catch {
      setError("Network error. Please check your connection and try again.");
      setLoading(false);
    }
  };

  const isDemoQuickLoginEnabled = process.env.NODE_ENV !== "production";

  const selectDemoRole = (roleKey: string, demoEmail: string) => {
    if (!isDemoQuickLoginEnabled) return;
    setSelectedRole(roleKey);
    setEmail(demoEmail);
    setError(null);
  };

  return (
    <AuthCardShell>
      {/* Card Title & Subtitle */}
      <div style={{ textAlign: "center", marginBottom: "24px" }}>
        <h1
          style={{
            fontSize: "25px",
            fontFamily: "'Fraunces', Georgia, serif",
            fontWeight: 500,
            color: "#18181b",
            margin: "0 0 6px",
            letterSpacing: "-0.01em",
          }}
        >
          Log in to NoyyalSense
        </h1>
        <p
          style={{
            fontSize: "13.5px",
            color: "#71717a",
            margin: 0,
          }}
        >
          Sign in to your role-based workspace
        </p>
      </div>

      {/* Quick Role Selection Pills (development only; never embeds credentials) */}
      {isDemoQuickLoginEnabled && (
        <>
          <div style={{ marginBottom: "20px" }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: "8px",
                marginBottom: "8px",
              }}
            >
              <button
                type="button"
                onClick={() => selectDemoRole("admin", "admin@smarttiruppur.local")}
                style={{
                  height: "42px",
                  borderRadius: "10px",
                  border: selectedRole === "admin" ? "1.5px solid #18181b" : "1px solid #e4e4e7",
                  background: selectedRole === "admin" ? "#fafafa" : "#ffffff",
                  color: selectedRole === "admin" ? "#18181b" : "#3f3f46",
                  fontWeight: 500,
                  fontSize: "12.5px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  transition: "all 0.15s ease",
                }}
              >
                <span>👑</span>
                <span>Admin</span>
              </button>

              <button
                type="button"
                onClick={() => selectDemoRole("regulator", "regulator@smarttiruppur.local")}
                style={{
                  height: "42px",
                  borderRadius: "10px",
                  border: selectedRole === "regulator" ? "1.5px solid #18181b" : "1px solid #e4e4e7",
                  background: selectedRole === "regulator" ? "#fafafa" : "#ffffff",
                  color: selectedRole === "regulator" ? "#18181b" : "#3f3f46",
                  fontWeight: 500,
                  fontSize: "12.5px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  transition: "all 0.15s ease",
                }}
              >
                <span>🛡️</span>
                <span>Regulator</span>
              </button>

              <button
                type="button"
                onClick={() => selectDemoRole("industry", "industry@smarttiruppur.local")}
                style={{
                  height: "42px",
                  borderRadius: "10px",
                  border: selectedRole === "industry" ? "1.5px solid #18181b" : "1px solid #e4e4e7",
                  background: selectedRole === "industry" ? "#fafafa" : "#ffffff",
                  color: selectedRole === "industry" ? "#18181b" : "#3f3f46",
                  fontWeight: 500,
                  fontSize: "12.5px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  transition: "all 0.15s ease",
                }}
              >
                <span>🏭</span>
                <span>Industry</span>
              </button>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "8px",
              }}
            >
              <button
                type="button"
                onClick={() => selectDemoRole("groundwater", "groundwater@smarttiruppur.local")}
                style={{
                  height: "38px",
                  borderRadius: "10px",
                  border: selectedRole === "groundwater" ? "1.5px solid #18181b" : "1px solid #e4e4e7",
                  background: selectedRole === "groundwater" ? "#fafafa" : "#ffffff",
                  color: selectedRole === "groundwater" ? "#18181b" : "#52525b",
                  fontWeight: 500,
                  fontSize: "12px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  transition: "all 0.15s ease",
                }}
              >
                <span>🌐</span>
                <span>GW Officer</span>
              </button>

              <button
                type="button"
                onClick={() => selectDemoRole("citizen", "citizen@smarttiruppur.local")}
                style={{
                  height: "38px",
                  borderRadius: "10px",
                  border: selectedRole === "citizen" ? "1.5px solid #18181b" : "1px solid #e4e4e7",
                  background: selectedRole === "citizen" ? "#fafafa" : "#ffffff",
                  color: selectedRole === "citizen" ? "#18181b" : "#52525b",
                  fontWeight: 500,
                  fontSize: "12px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  transition: "all 0.15s ease",
                }}
              >
                <span>👤</span>
                <span>Citizen</span>
              </button>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              margin: "20px 0",
              color: "#a1a1aa",
              fontSize: "12px",
            }}
          >
            <div style={{ flex: 1, height: "1px", background: "#f4f4f5" }} />
            <span style={{ padding: "0 10px", color: "#a1a1aa" }}>or</span>
            <div style={{ flex: 1, height: "1px", background: "#f4f4f5" }} />
          </div>
        </>
      )}

      {/* Error Message */}
      {error && (
        <div
          role="alert"
          style={{
            background: "#fef2f2",
            border: "1px solid #fee2e2",
            color: "#991b1b",
            padding: "10px 14px",
            borderRadius: "10px",
            fontSize: "13px",
            marginBottom: "16px",
          }}
        >
          {error}
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSubmit} style={{ display: "grid", gap: "16px" }}>
        <div>
          <label
            htmlFor="login-email"
            style={{
              display: "block",
              fontSize: "13px",
              fontWeight: 500,
              color: "#3f3f46",
              marginBottom: "6px",
            }}
          >
            Email address
          </label>
          <input
            id="login-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="e.g. citizen@example.com"
            required
            disabled={loading}
            style={{
              width: "100%",
              padding: "12px 14px",
              border: "1px solid #e4e4e7",
              borderRadius: "10px",
              background: "#ffffff",
              color: "#18181b",
              fontSize: "14px",
              outline: "none",
              boxSizing: "border-box",
            }}
          />
        </div>

        <div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "6px",
            }}
          >
            <label
              htmlFor="login-password"
              style={{
                fontSize: "13px",
                fontWeight: 500,
                color: "#3f3f46",
              }}
            >
              Password
            </label>
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                cursor: "pointer",
                color: "#0284c7",
                fontSize: "12.5px",
                fontWeight: 500,
              }}
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
          <input
            id="login-password"
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••••••"
            required
            disabled={loading}
            style={{
              width: "100%",
              padding: "12px 14px",
              border: "1px solid #e4e4e7",
              borderRadius: "10px",
              background: "#ffffff",
              color: "#18181b",
              fontSize: "14px",
              outline: "none",
              boxSizing: "border-box",
            }}
          />
        </div>

        <button
          id="login-submit-btn"
          type="submit"
          disabled={loading}
          style={{
            width: "100%",
            background: "#18181b",
            color: "#ffffff",
            border: "none",
            borderRadius: "10px",
            padding: "13px",
            fontSize: "14px",
            fontWeight: 600,
            cursor: loading ? "wait" : "pointer",
            marginTop: "4px",
            transition: "background 0.15s ease",
          }}
        >
          {loading ? "Signing in…" : "Sign In"}
        </button>
      </form>

      <div style={{ marginTop: "20px", textAlign: "center" }}>
        <p
          style={{
            fontSize: "12.5px",
            color: "#71717a",
            margin: "0 0 10px",
          }}
        >
          Don&rsquo;t have a citizen account?{" "}
          <Link
            id="login-signup-link"
            href="/signup"
            style={{
              color: "#18181b",
              fontWeight: 600,
              textDecoration: "underline",
            }}
          >
            Sign up
          </Link>
        </p>
        <p
          style={{
            fontSize: "11.5px",
            color: "#71717a",
            margin: 0,
            lineHeight: 1.45,
          }}
        >
          Privileged Regulator, Industry, Groundwater Officer, and Administrator accounts are issued directly by platform administrators.
        </p>
      </div>
    </AuthCardShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div style={{ textAlign: "center", padding: "60px 20px" }}>
          <p style={{ color: "#71717a", fontSize: "14px" }}>Loading portal…</p>
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
