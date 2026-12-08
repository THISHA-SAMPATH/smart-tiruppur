"use client";

import { useState, Suspense } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import AuthCardShell, { parseAuthApiResponse } from "@/components/AuthCardShell";

function SignupForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      setError("Please enter your full name.");
      return;
    }
    if (!trimmedEmail) {
      setError("Please enter your email address.");
      return;
    }
    if (password.length < 8 || password.length > 128 || password.trim().length === 0) {
      setError("Password must be between 8 and 128 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          email: trimmedEmail,
          password,
          confirmPassword,
        }),
      });

      const parsed = await parseAuthApiResponse(res, "Registration");
      if (!parsed.ok) {
        setError(parsed.error);
        setLoading(false);
        return;
      }

      router.push("/citizen");
      router.refresh();
    } catch {
      setError("Network error. Please check your connection and try again.");
      setLoading(false);
    }
  };

  return (
    <AuthCardShell>
      <div style={{ textAlign: "center", marginBottom: "20px" }}>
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
          Create Citizen Account
        </h1>
        <p style={{ fontSize: "13.5px", color: "#71717a", margin: 0 }}>
          Sign up to submit civic water observations and view public environmental metrics
        </p>
      </div>

      <div
        style={{
          background: "#f8fafc",
          border: "1px solid #e2e8f0",
          color: "#475569",
          padding: "10px 12px",
          borderRadius: "10px",
          fontSize: "12px",
          lineHeight: 1.45,
          marginBottom: "18px",
        }}
      >
        Public registration creates a standard <strong>Citizen</strong> account. Regulatory, industry, groundwater officer, and administrator accounts are issued by platform administrators.
      </div>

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

      <form onSubmit={handleSubmit} style={{ display: "grid", gap: "14px" }}>
        <div>
          <label
            htmlFor="signup-name"
            style={{
              display: "block",
              fontSize: "13px",
              fontWeight: 500,
              color: "#3f3f46",
              marginBottom: "6px",
            }}
          >
            Full name
          </label>
          <input
            id="signup-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Karthik Sundaram"
            required
            maxLength={120}
            disabled={loading}
            style={{
              width: "100%",
              padding: "11px 14px",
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
          <label
            htmlFor="signup-email"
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
            id="signup-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            required
            disabled={loading}
            style={{
              width: "100%",
              padding: "11px 14px",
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
              htmlFor="signup-password"
              style={{
                fontSize: "13px",
                fontWeight: 500,
                color: "#3f3f46",
              }}
            >
              Password (8–128 characters)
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
            id="signup-password"
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            required
            minLength={8}
            maxLength={128}
            disabled={loading}
            style={{
              width: "100%",
              padding: "11px 14px",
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
          <label
            htmlFor="signup-confirm-password"
            style={{
              display: "block",
              fontSize: "13px",
              fontWeight: 500,
              color: "#3f3f46",
              marginBottom: "6px",
            }}
          >
            Confirm password
          </label>
          <input
            id="signup-confirm-password"
            type={showPassword ? "text" : "password"}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter password"
            required
            minLength={8}
            maxLength={128}
            disabled={loading}
            style={{
              width: "100%",
              padding: "11px 14px",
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
          id="signup-submit-btn"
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
          {loading ? "Creating account…" : "Create Citizen Account"}
        </button>
      </form>

      <p
        style={{
          fontSize: "12.5px",
          color: "#71717a",
          textAlign: "center",
          marginTop: "20px",
          marginBottom: 0,
        }}
      >
        Already have an account?{" "}
        <Link
          id="signup-login-link"
          href="/login"
          style={{
            color: "#18181b",
            fontWeight: 600,
            textDecoration: "underline",
          }}
        >
          Sign in
        </Link>
      </p>
    </AuthCardShell>
  );
}

export default function SignupPage() {
  return (
    <Suspense
      fallback={
        <div style={{ textAlign: "center", padding: "60px 20px" }}>
          <p style={{ color: "#71717a", fontSize: "14px" }}>Loading registration…</p>
        </div>
      }
    >
      <SignupForm />
    </Suspense>
  );
}
