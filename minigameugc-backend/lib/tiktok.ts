import {
  createHmac,
  timingSafeEqual
} from "node:crypto";

import {
  requiredEnv,
  HttpError
} from "./supabase.js";

const API_BASE =
  process.env.TIKTOK_API_BASE_URL ||
  "https://open.tiktokapis.com";

export interface TikTokTokens {
  open_id: string;
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
}

interface TikTokOrderInput {
  id: string;
  productName: string;
  beans: number;
  imageUrl?: string | null;
}

interface TikTokOrderResponse {
  trade_order_id: string;
}

// ====================================
// OAUTH LOGIN
// ====================================

export async function exchangeTikTokCode(
  code: string
): Promise<TikTokTokens> {
  const body = new URLSearchParams({
    client_key:
      requiredEnv("TIKTOK_CLIENT_KEY"),
    client_secret:
      requiredEnv("TIKTOK_CLIENT_SECRET"),
    code,
    grant_type: "authorization_code"
  });

  const response = await fetch(
    `${API_BASE}/v2/oauth/token/`,
    {
      method: "POST",
      headers: {
        "Content-Type":
          "application/x-www-form-urlencoded"
      },
      body,
      signal: AbortSignal.timeout(15000)
    }
  );

  const result = await response.json();

  if (
    !response.ok ||
    result.error ||
    !result.open_id ||
    !result.access_token ||
    !Number.isFinite(
      Number(result.expires_in)
    ) ||
    Number(result.expires_in) <= 0
  ) {
    throw new HttpError(
      401,
      "TikTok authentication failed"
    );
  }

  return result as TikTokTokens;
}

// ====================================
// REFRESH ACCESS TOKEN
// ====================================

export async function refreshTikTokToken(
  refreshToken: string
): Promise<TikTokTokens> {
  const body = new URLSearchParams({
    client_key:
      requiredEnv("TIKTOK_CLIENT_KEY"),
    client_secret:
      requiredEnv("TIKTOK_CLIENT_SECRET"),
    grant_type: "refresh_token",
    refresh_token: refreshToken
  });

  const response = await fetch(
    `${API_BASE}/v2/oauth/token/`,
    {
      method: "POST",
      headers: {
        "Content-Type":
          "application/x-www-form-urlencoded"
      },
      body,
      signal: AbortSignal.timeout(15000)
    }
  );

  const result = await response.json();

  if (
    !response.ok ||
    result.error ||
    !result.open_id ||
    !result.access_token ||
    !Number.isFinite(
      Number(result.expires_in)
    ) ||
    Number(result.expires_in) <= 0
  ) {
    throw new HttpError(
      401,
      "TikTok session expired. Login again."
    );
  }

  return result as TikTokTokens;
}

// ====================================
// CREATE PAYMENT ORDER
// ====================================

export async function createTikTokOrder(
  accessToken: string,
  order: TikTokOrderInput
): Promise<TikTokOrderResponse> {
  const orderInfo: Record<string, unknown> = {
    order_id: order.id,
    product_name: order.productName,
    quantity: 1,
    quantity_unit: "item"
  };

  if (order.imageUrl) {
    orderInfo.image_url = order.imageUrl;
  }

  const response = await fetch(
    `${API_BASE}/v2/minis/trade_order/create/`,
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        token_type: "BEANS",
        token_amount: order.beans,
        order_info: orderInfo
      }),
      signal: AbortSignal.timeout(15000)
    }
  );

  const result = await response.json();

  if (
    response.status === 401
  ) {
    throw new HttpError(
      401,
      "TikTok session expired. Login again."
    );
  }

  if (
    !response.ok ||
    result.error?.code !== "ok" ||
    !result.data?.trade_order_id
  ) {
    throw new HttpError(
      502,
      "TikTok order creation failed"
    );
  }

  return {
    trade_order_id:
      result.data.trade_order_id
  };
}

// ====================================
// WEBHOOK SIGNATURE VERIFICATION
// ====================================

export function verifyTikTokSignature(
  rawBody: Buffer,
  signatureHeader: string
): boolean {
  const values = new Map<string, string>();

  for (
    const part of signatureHeader.split(",")
  ) {
    const separator = part.indexOf("=");

    if (separator === -1) {
      continue;
    }

    const key =
      part.slice(0, separator).trim();

    const value =
      part.slice(separator + 1).trim();

    values.set(key, value);
  }

  const timestamp = values.get("t");
  const signature = values.get("s");

  if (
    !timestamp ||
    !signature ||
    !/^\d+$/.test(timestamp) ||
    !/^[a-fA-F0-9]{64}$/.test(signature)
  ) {
    return false;
  }

  const time = Number(timestamp);
  const now = Math.floor(Date.now() / 1000);

  if (
    !Number.isSafeInteger(time) ||
    Math.abs(now - time) > 300
  ) {
    return false;
  }

  const expected = createHmac(
    "sha256",
    requiredEnv("TIKTOK_CLIENT_SECRET")
  )
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();

  const received =
    Buffer.from(signature, "hex");

  if (
    expected.length !== received.length
  ) {
    return false;
  }

  return timingSafeEqual(
    expected,
    received
  );
}