"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import type { UserSessionPayload } from "@/lib/auth";
import { clearApiClientCache, setApiCacheScope } from "@/lib/api";

interface AuthContextType {
  user: UserSessionPayload | null;
  loading: boolean;
  logout: () => Promise<void>;
  refetchUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  logout: async () => {},
  refetchUser: async () => {},
});

export const AUTH_SYNC_STORAGE_KEY = "noyyalsense_auth_sync";

function isPublicPathname(pathname: string | null): boolean {
  if (!pathname) return true;
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/about" ||
    pathname === "/map" ||
    pathname.startsWith("/verify") ||
    pathname.startsWith("/simulator")
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserSessionPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  const fetchCurrentUser = async () => {
    try {
      const res = await fetch("/api/auth/me");
      if (res.ok) {
        const data = await res.json();
        setUser(data.user);
        setApiCacheScope(
          data.user ? { id: data.user.id, role: data.user.role } : null,
        );
      } else {
        setUser(null);
        setApiCacheScope(null);
      }
    } catch {
      setUser(null);
      setApiCacheScope(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchCurrentUser();
  }, [pathname]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_SYNC_STORAGE_KEY) return;
      clearApiClientCache();
      setApiCacheScope(null);
      setUser(null);
      if (!isPublicPathname(pathname)) {
        router.replace("/login");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [pathname, router]);

  const logout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      clearApiClientCache();
      setApiCacheScope(null);
      setUser(null);
      try {
        window.localStorage.setItem(AUTH_SYNC_STORAGE_KEY, `logout:${Date.now()}`);
      } catch {
        // Ignore storage write errors
      }
      router.push("/login");
      router.refresh();
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        logout,
        refetchUser: fetchCurrentUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
