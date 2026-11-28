import { createClient } from "@supabase/supabase-js";
import type {
  VercelRequest,
  VercelResponse
} from "@vercel/node";

import jwt from "jsonwebtoken";

export function requiredEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(
      `Missing environment variable: ${name}`
    );
  }

  return value;
}

export const supabase = createClient(
  requiredEnv("SUPABASE_URL"),
  requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
);

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

export function createSessionToken(
  playerId: string
): string {
  return jwt.sign(
    {
      sub: playerId,
      type: "player"
    },
    requiredEnv("JWT_SECRET"),
    {
      expiresIn: "12h",
      issuer: "minigameugc",
      audience: "minigameugc-games",
      algorithm: "HS256"
    }
  );
}

export function requirePlayer(
  req: VercelRequest
): string {
  const authorization =
    req.headers.authorization;

  if (
    !authorization ||
    !authorization.startsWith("Bearer ")
  ) {
    throw new HttpError(
      401,
      "Authentication required"
    );
  }

  try {
    const token = authorization.slice(7);

    const decoded = jwt.verify(
      token,
      requiredEnv("JWT_SECRET"),
      {
        issuer: "minigameugc",
        audience: "minigameugc-games",
        algorithms: ["HS256"]
      }
    );

    if (
      typeof decoded === "string" ||
      decoded.type !== "player" ||
      typeof decoded.sub !== "string"
    ) {
      throw new Error("Invalid session");
    }

    return decoded.sub;

  } catch {
    throw new HttpError(
      401,
      "Invalid or expired session"
    );
  }
}

export function handleError(
  res: VercelResponse,
  error: unknown
) {
  if (error instanceof HttpError) {
    return res.status(error.status).json({
      success: false,
      error: error.message
    });
  }

  console.error(
    "Backend request failed",
    error instanceof Error
      ? error.name
      : "Unknown error"
  );

  return res.status(500).json({
    success: false,
    error: "Internal server error"
  });
}

export function sandboxMode(): boolean {
  const value = requiredEnv("TIKTOK_SANDBOX");

  if (
    value !== "true" &&
    value !== "false"
  ) {
    throw new Error(
      "Invalid TIKTOK_SANDBOX value"
    );
  }

  return value === "true";
}

export function handleCors(
  req: VercelRequest,
  res: VercelResponse
): boolean {
  const origin = req.headers.origin;
  const allowed = process.env.ALLOWED_ORIGIN;

  if (allowed && origin === allowed) {
    res.setHeader(
      "Access-Control-Allow-Origin",
      allowed
    );

    res.setHeader("Vary", "Origin");

    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization"
    );

    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, OPTIONS"
    );
  }

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return true;
  }

  return false;
}