import { hashPassword } from "./password";

export class AdminBootstrapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminBootstrapError";
  }
}

export interface AdminBootstrapUserRecord {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
}

export interface AdminBootstrapClient {
  user: {
    findUnique: (args: { where: { email: string } }) => Promise<AdminBootstrapUserRecord | null>;
    count: (args: { where: { role: "ADMIN" } }) => Promise<number>;
    create: (args: {
      data: {
        name: string;
        email: string;
        passwordHash: string;
        role: "ADMIN";
        industryUnitId: null;
        organization: string | null;
        active: true;
        tokenVersion: number;
      };
    }) => Promise<AdminBootstrapUserRecord>;
  };
}

export interface AdminBootstrapInput {
  name: string;
  email: string;
  password: string;
  organization?: string | null;
}

export type AdminBootstrapResult =
  | {
      status: "created" | "already_exists";
      user: {
        id: string;
        name: string;
        email: string;
        role: "ADMIN";
      };
    }
  | {
      status: "admin_already_exists";
      existingAdminCount: number;
    };

export const DISALLOWED_BOOTSTRAP_PASSWORDS = new Set([
  "smarttiruppur2026!",
  "changeme",
  "change-me",
  "password",
  "password123",
  "password1234",
  "admin",
  "admin123",
  "admin1234",
  "123456789012",
  "your_password_here",
  "qwerty123456",
]);

function isBootstrapEmailValid(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Validate explicit admin bootstrap credentials without ever echoing secrets.
 */
export function validateAdminBootstrapInput(input: AdminBootstrapInput): {
  name: string;
  email: string;
  password: string;
  organization: string | null;
} {
  if (typeof input.name !== "string") {
    throw new AdminBootstrapError("Admin name is required.");
  }
  const name = input.name.trim();
  if (name.length === 0 || name.length > 120) {
    throw new AdminBootstrapError("Admin name must be between 1 and 120 characters.");
  }

  if (typeof input.email !== "string") {
    throw new AdminBootstrapError("Admin email is required.");
  }
  const email = input.email.trim().toLowerCase();
  if (!isBootstrapEmailValid(email)) {
    throw new AdminBootstrapError("Admin email must be a valid email address.");
  }

  if (typeof input.password !== "string" || input.password.trim().length === 0) {
    throw new AdminBootstrapError("Admin password is required.");
  }
  if (input.password.length < 12 || input.password.length > 128) {
    throw new AdminBootstrapError("Admin password must be between 12 and 128 characters.");
  }
  if (DISALLOWED_BOOTSTRAP_PASSWORDS.has(input.password.trim().toLowerCase())) {
    throw new AdminBootstrapError(
      "Admin password cannot be a known default, placeholder, or weak demonstration password.",
    );
  }

  let organization: string | null = null;
  if (input.organization !== undefined && input.organization !== null) {
    if (typeof input.organization !== "string" || input.organization.trim().length > 160) {
      throw new AdminBootstrapError("Organization must be a string up to 160 characters.");
    }
    organization = input.organization.trim() || null;
  }

  return {
    name,
    email,
    password: input.password,
    organization,
  };
}

/**
 * Provision the initial ADMIN account idempotently against PostgreSQL.
 * Uses the platform's canonical bcrypt password hashing implementation.
 */
export async function bootstrapInitialAdmin(
  client: AdminBootstrapClient,
  input: AdminBootstrapInput,
): Promise<AdminBootstrapResult> {
  const normalized = validateAdminBootstrapInput(input);

  const existingByEmail = await client.user.findUnique({
    where: { email: normalized.email },
  });

  if (existingByEmail) {
    if (existingByEmail.role === "ADMIN") {
      return {
        status: "already_exists",
        user: {
          id: existingByEmail.id,
          name: existingByEmail.name,
          email: existingByEmail.email,
          role: "ADMIN",
        },
      };
    }
    throw new AdminBootstrapError(
      "An account with this email already exists with a non-ADMIN role. Refusing to elevate privileges.",
    );
  }

  const existingAdminCount = await client.user.count({
    where: { role: "ADMIN" },
  });

  if (existingAdminCount > 0) {
    return {
      status: "admin_already_exists",
      existingAdminCount,
    };
  }

  const passwordHash = await hashPassword(normalized.password);

  try {
    const created = await client.user.create({
      data: {
        name: normalized.name,
        email: normalized.email,
        passwordHash,
        role: "ADMIN",
        industryUnitId: null,
        organization: normalized.organization,
        active: true,
        tokenVersion: 0,
      },
    });

    return {
      status: "created",
      user: {
        id: created.id,
        name: created.name,
        email: created.email,
        role: "ADMIN",
      },
    };
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      (error as { code?: unknown }).code === "P2002"
    ) {
      const racedUser = await client.user.findUnique({
        where: { email: normalized.email },
      });
      if (racedUser && racedUser.role === "ADMIN") {
        return {
          status: "already_exists",
          user: {
            id: racedUser.id,
            name: racedUser.name,
            email: racedUser.email,
            role: "ADMIN",
          },
        };
      }
      throw new AdminBootstrapError(
        "Admin account creation conflicted with an existing non-ADMIN record.",
      );
    }
    throw error;
  }
}

