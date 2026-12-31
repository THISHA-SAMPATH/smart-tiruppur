"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";

export default function Nav() {
  const pathname = usePathname();
  const { user, logout, loading } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [hoveredDropdown, setHoveredDropdown] = useState<string | null>(null);
  const [pinnedDropdown, setPinnedDropdown] = useState<string | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const activeDropdown = pinnedDropdown ?? hoveredDropdown;

  const dropdownRef = useRef<HTMLDivElement>(null);
  const dropdownContainerRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const dropdownTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const userMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const userMenuButtonRef = useRef<HTMLButtonElement | null>(null);

  const closeAllMenus = () => {
    setHoveredDropdown(null);
    setPinnedDropdown(null);
    setUserMenuOpen(false);
  };

  // Close dropdowns when pathname changes or when clicking outside / pressing Escape
  useEffect(() => {
    setMobileMenuOpen(false);
    closeAllMenus();
  }, [pathname]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        closeAllMenus();
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const openName = pinnedDropdown ?? hoveredDropdown;
      if (openName) {
        const wasFocusedInside = Boolean(
          dropdownContainerRefs.current[openName]?.contains(document.activeElement),
        );
        closeAllMenus();
        if (wasFocusedInside) {
          dropdownTriggerRefs.current[openName]?.focus();
        }
        return;
      }
      if (userMenuOpen) {
        const wasUserFocused = Boolean(
          userMenuContainerRef.current?.contains(document.activeElement),
        );
        setUserMenuOpen(false);
        if (wasUserFocused) {
          userMenuButtonRef.current?.focus();
        }
        return;
      }
      if (mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [hoveredDropdown, pinnedDropdown, userMenuOpen, mobileMenuOpen]);

  if (pathname === "/login") return null;

  const isActive = (path: string) =>
    path === "/" ? pathname === "/" : pathname.startsWith(path);

  const isDropdownActive = (paths: string[]) =>
    paths.some((p) => pathname.startsWith(p));

  const getRoleBadgeClass = (role: string) => {
    switch (role) {
      case "ADMIN":
        return "badge-investigate";
      case "REGULATOR":
        return "badge-normal";
      case "INDUSTRY":
        return "badge-abstain";
      case "GROUNDWATER_OFFICER":
        return "badge-normal";
      case "CITIZEN":
        return "badge-normal";
      default:
        return "badge-normal";
    }
  };

  const formatRoleLabel = (role: string) => {
    switch (role) {
      case "ADMIN":
        return "ADMIN";
      case "REGULATOR":
        return "REGULATOR";
      case "INDUSTRY":
        return "INDUSTRY";
      case "GROUNDWATER_OFFICER":
        return "GW OFFICER";
      case "CITIZEN":
        return "CITIZEN";
      default:
        return role;
    }
  };

  const getIndustryRouteForRole = (role?: string) => {
    switch (role) {
      case "REGULATOR":
        return "/regulator";
      case "INDUSTRY":
        return "/industry";
      case "CITIZEN":
        return "/citizen";
      case "ADMIN":
      default:
        return "/admin";
    }
  };

  const getIndustryLabelForRole = (role?: string) => {
    switch (role) {
      case "REGULATOR":
        return "Regulator Hub";
      case "INDUSTRY":
        return "My Facility";
      case "CITIZEN":
        return "Citizen Portal";
      case "ADMIN":
      default:
        return "Industries";
    }
  };

  const handleDropdownMouseEnter = (name: string) => {
    setHoveredDropdown(name);
    if (pinnedDropdown && pinnedDropdown !== name) {
      setPinnedDropdown(null);
    }
  };

  const handleDropdownMouseLeave = (name: string) => {
    setHoveredDropdown((prev) => (prev === name ? null : prev));
  };

  const handleDropdownButtonClick = (name: string) => {
    setUserMenuOpen(false);
    if (pinnedDropdown === name) {
      setPinnedDropdown(null);
      setHoveredDropdown(null);
    } else {
      setPinnedDropdown(name);
      setHoveredDropdown(name);
    }
  };

  const handleDropdownKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
    name: string,
  ) => {
    const container = dropdownContainerRefs.current[name];
    if (!container) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (activeDropdown !== name) {
        setPinnedDropdown(name);
        setHoveredDropdown(name);
        requestAnimationFrame(() => {
          const firstItem = container.querySelector<HTMLElement>(".nav-dropdown-item");
          firstItem?.focus();
        });
        return;
      }
      const items = Array.from(
        container.querySelectorAll<HTMLElement>(".nav-dropdown-item"),
      );
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLElement);
      const next = idx >= 0 ? items[(idx + 1) % items.length] : items[0];
      next.focus();
    } else if (event.key === "ArrowUp" && activeDropdown === name) {
      event.preventDefault();
      const items = Array.from(
        container.querySelectorAll<HTMLElement>(".nav-dropdown-item"),
      );
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLElement);
      if (idx <= 0) {
        dropdownTriggerRefs.current[name]?.focus();
      } else {
        items[idx - 1].focus();
      }
    }
  };

  const desktopDropdowns = user
    ? [
        {
          id: "intelligence",
          label: "Intelligence ▾",
          activePaths: ["/monitoring", "/groundwater", "/steri", "/predictions"],
          items: [
            { href: "/monitoring", label: "Environment", trackActive: true },
            { href: "/groundwater", label: "Groundwater", trackActive: true },
            { href: "/steri", label: "STERI Index", trackActive: true },
            { href: "/predictions", label: "Early Warning", trackActive: true },
          ],
        },
        {
          id: "operations",
          label: "Operations ▾",
          activePaths: [
            "/actions",
            "/flood-analysis",
            getIndustryRouteForRole(user.role),
            "/evidence",
          ],
          items: [
            { href: "/actions", label: "Action Engine", trackActive: true },
            { href: "/flood-analysis", label: "Flood Analysis", trackActive: true },
            {
              href: getIndustryRouteForRole(user.role),
              label: getIndustryLabelForRole(user.role),
              trackActive: true,
            },
            { href: "/evidence", label: "Incidents", trackActive: true },
          ],
        },
        {
          id: "compliance",
          label: "Compliance ▾",
          activePaths: ["/circularity", "/verify", "/evidence"],
          items: [
            { href: "/circularity", label: "Circularity", trackActive: true },
            { href: "/verify", label: "DPP Verification", trackActive: true },
            { href: "/evidence", label: "Evidence Ledger", trackActive: true },
          ],
        },
        {
          id: "more",
          label: "More ▾",
          activePaths: ["/map", "/scenarios", "/about"],
          items: [
            { href: "/map", label: "GIS Map", trackActive: true },
            { href: "/scenarios", label: "Scenarios", trackActive: true },
            { href: "/monitoring", label: "Data Sources", trackActive: false },
            { href: "/about", label: "System Status", trackActive: true },
          ],
        },
      ]
    : [];

  return (
    <nav className="topnav" ref={dropdownRef}>
      {/* Brand Logo */}
      <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
        <Link href={user ? getRoleHomePath(user.role) : "/"} className="brand">
          NoyyalSense<span>TN</span>
        </Link>
      </div>

      {/* Primary Desktop Navigation Groups */}
      {!loading && user && (
        <div className="links links-desktop" style={{ alignItems: "center" }}>
          {/* Overview */}
          <Link
            href={getRoleHomePath(user.role)}
            className={`nav-link-item ${isActive(getRoleHomePath(user.role)) ? "active" : ""}`}
          >
            Overview
          </Link>

          {/* Public 3D page, for roles that cannot open /terrain */}
          {(user.role === "CITIZEN" || user.role === "INDUSTRY") && (
            <a href="/3d" className="nav-link-item">
              3D Model
            </a>
          )}

          {/* Digital Twin & Environmental Analysis (Restricted to ADMIN, REGULATOR, GROUNDWATER_OFFICER) */}
          {(user.role === "ADMIN" ||
            user.role === "REGULATOR" ||
            user.role === "GROUNDWATER_OFFICER") && (
            <>
              <Link
                href="/terrain"
                className={`nav-link-item ${isActive("/terrain") ? "active" : ""}`}
              >
                Maps & 3D Model
              </Link>

              <Link
                href="/terrain-map-prototype"
                className={`nav-link-item ${isActive("/terrain-map-prototype") ? "active" : ""}`}
              >
                Environmental Analysis
              </Link>
            </>
          )}

          {/* Primary Desktop Dropdown Groups */}
          {desktopDropdowns.map((group) => {
            const isOpen = activeDropdown === group.id;
            const menuId = `nav-menu-${group.id}`;
            return (
              <div
                key={group.id}
                ref={(el) => {
                  dropdownContainerRefs.current[group.id] = el;
                }}
                className="nav-dropdown"
                onMouseEnter={() => handleDropdownMouseEnter(group.id)}
                onMouseLeave={() => handleDropdownMouseLeave(group.id)}
                onKeyDown={(e) => handleDropdownKeyDown(e, group.id)}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setPinnedDropdown((prev) => (prev === group.id ? null : prev));
                  }
                }}
              >
                <button
                  ref={(el) => {
                    dropdownTriggerRefs.current[group.id] = el;
                  }}
                  type="button"
                  aria-expanded={isOpen}
                  aria-haspopup="true"
                  aria-controls={menuId}
                  className={`nav-link-item ${isDropdownActive(group.activePaths) ? "active" : ""}`}
                  onClick={() => handleDropdownButtonClick(group.id)}
                >
                  {group.label}
                </button>
                {isOpen && (
                  <div id={menuId} className="nav-dropdown-menu">
                    {group.items.map((item) => (
                      <Link
                        key={`${group.id}-${item.label}`}
                        href={item.href}
                        className={`nav-dropdown-item ${item.trackActive && isActive(item.href) ? "active" : ""}`}
                        onClick={() => closeAllMenus()}
                      >
                        {item.label}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Right Controls: User Profile & Compact Role Badge */}
      <div className="nav-right-controls" style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
        {!loading && !user && pathname !== "/login" && (
          <a href="/3d" className="nav-link-item">
            3D Model
          </a>
        )}
        {!loading && !user && pathname !== "/login" && (
          <Link href="/login" className="btn btn-ghost" style={{ padding: "6px 14px", fontSize: "13px" }}>
            Sign In
          </Link>
        )}

        {!loading && user && (
          <div ref={userMenuContainerRef} style={{ position: "relative" }}>
            <button
              ref={userMenuButtonRef}
              className="nav-user-btn"
              type="button"
              aria-expanded={userMenuOpen}
              aria-haspopup="true"
              onClick={() => {
                setPinnedDropdown(null);
                setHoveredDropdown(null);
                setUserMenuOpen((prev) => !prev);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                background: "transparent",
                border: "none",
                cursor: "pointer",
                padding: "4px 8px",
                borderRadius: "var(--radius-sm)",
              }}
            >
              <span className={`badge ${getRoleBadgeClass(user.role)}`} style={{ fontSize: "10.5px", padding: "2px 8px" }}>
                <span className="badge-dot" />
                {formatRoleLabel(user.role)}
              </span>
              <span className="nav-user-name" style={{ fontSize: "13px", fontWeight: 600, color: "var(--ink)" }}>
                {user.name.split(" ")[0]} ▾
              </span>
            </button>

            {/* User Dropdown Menu */}
            {userMenuOpen && (
              <div
                className="nav-dropdown-menu"
                style={{ right: 0, left: "auto", minWidth: "180px", marginTop: "4px" }}
              >
                <div style={{ padding: "8px 12px", borderBottom: "1px solid var(--hairline)" }}>
                  <div style={{ fontSize: "11px", color: "var(--ink-soft)" }}>Logged in as</div>
                  <div style={{ fontSize: "12.5px", fontWeight: 700, color: "var(--ink)" }}>{user.name}</div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setUserMenuOpen(false);
                    void logout();
                  }}
                  className="nav-dropdown-item"
                  style={{
                    width: "100%",
                    textAlign: "left",
                    color: "var(--madder)",
                    fontWeight: 600,
                    marginTop: "2px",
                  }}
                >
                  Sign Out
                </button>
              </div>
            )}
          </div>
        )}

        {/* Mobile Hamburger Button */}
        <button
          type="button"
          className="nav-hamburger"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label="Toggle navigation menu"
          aria-expanded={mobileMenuOpen}
        >
          {mobileMenuOpen ? "✕" : "☰"}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="nav-mobile-drawer">
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {!loading && user && (
              <>
                <Link href={getRoleHomePath(user.role)} className="nav-link-item">
                  Overview
                </Link>
                {(user.role === "CITIZEN" || user.role === "INDUSTRY") && (
                  <a href="/3d" className="nav-link-item">
                    3D Model
                  </a>
                )}
                {(user.role === "ADMIN" ||
                  user.role === "REGULATOR" ||
                  user.role === "GROUNDWATER_OFFICER") && (
                  <>
                    <Link href="/terrain" className="nav-link-item">
                      Maps & 3D Model
                    </Link>
                    <Link href="/terrain-map-prototype" className="nav-link-item">
                      Environmental Analysis
                    </Link>
                  </>
                )}
                <Link href="/map" className="nav-link-item">
                  GIS Map
                </Link>
                <div style={{ padding: "6px 0", borderTop: "1px solid var(--hairline)", fontWeight: 700, fontSize: "11px", color: "var(--ink-soft)" }}>
                  INTELLIGENCE
                </div>
                <Link href="/monitoring" className="nav-link-item">Environment</Link>
                <Link href="/groundwater" className="nav-link-item">Groundwater</Link>
                <Link href="/steri" className="nav-link-item">STERI Index</Link>
                <Link href="/predictions" className="nav-link-item">Early Warning</Link>
                <div style={{ padding: "6px 0", borderTop: "1px solid var(--hairline)", fontWeight: 700, fontSize: "11px", color: "var(--ink-soft)" }}>
                  OPERATIONS
                </div>
                <Link href="/actions" className="nav-link-item">Action Engine</Link>
                <Link href="/flood-analysis" className="nav-link-item">Flood Analysis</Link>
                <Link href={getIndustryRouteForRole(user.role)} className="nav-link-item">{getIndustryLabelForRole(user.role)}</Link>
                <Link href="/evidence" className="nav-link-item">Incidents</Link>
                <div style={{ padding: "6px 0", borderTop: "1px solid var(--hairline)", fontWeight: 700, fontSize: "11px", color: "var(--ink-soft)" }}>
                  COMPLIANCE
                </div>
                <Link href="/circularity" className="nav-link-item">Circularity</Link>
                <Link href="/verify" className="nav-link-item">DPP Verification</Link>
                <Link href="/evidence" className="nav-link-item">Evidence Ledger</Link>
                <div style={{ padding: "6px 0", borderTop: "1px solid var(--hairline)", fontWeight: 700, fontSize: "11px", color: "var(--ink-soft)" }}>
                  MORE
                </div>
                <Link href="/scenarios" className="nav-link-item">Scenarios</Link>
              </>
            )}

            {!loading && !user && pathname !== "/login" && (
              <div style={{ marginTop: "12px", paddingTop: "12px", borderTop: "1px solid var(--hairline)" }}>
                <Link href="/login" className="btn btn-ghost" style={{ width: "100%", justifyContent: "center" }}>
                  Sign In
                </Link>
              </div>
            )}

            {!loading && user && (
              <div className="nav-user-panel" style={{ marginTop: "12px", paddingTop: "12px", borderTop: "1px solid var(--hairline)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span className="small muted">
                    Logged in as <strong>{user.name}</strong>
                  </span>
                  <span className={`badge ${getRoleBadgeClass(user.role)}`} style={{ fontSize: "11px", padding: "2px 8px" }}>
                    <span className="badge-dot" />
                    {formatRoleLabel(user.role)}
                  </span>
                </div>

                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void logout();
                  }}
                  className="btn btn-ghost"
                  style={{
                    width: "100%",
                    justifyContent: "center",
                    padding: "8px 12px",
                    fontSize: "13px",
                    color: "var(--madder)",
                    borderColor: "var(--madder)",
                    marginTop: "8px",
                  }}
                >
                  Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </nav>
  );
}

function getRoleHomePath(role: string): string {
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
