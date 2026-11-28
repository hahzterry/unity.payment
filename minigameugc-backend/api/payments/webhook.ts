import type {
  VercelRequest,
  VercelResponse
} from "@vercel/node";

import {
  supabase,
  requiredEnv,
  sandboxMode
} from "../../lib/supabase.js";

import {
  verifyTikTokSignature
} from "../../lib/tiktok.js";

// Preserve original webhook request bytes

export const config = {
  api: {
    bodyParser: false
  }
};

async function readRawBody(
  req: VercelRequest
): Promise<Buffer> {
  const chunks: Buffer[] = [];

  let size = 0;

  const maxSize = 1024 * 1024;

  for await (const chunk of req) {
    const buffer =
      Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk);

    size += buffer.length;

    if (size > maxSize) {
      throw new Error(
        "Webhook body too large"
      );
    }

    chunks.push(buffer);
  }

  return Buffer.concat(chunks);
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed"
    });
  }

  try {
    const rawBody =
      await readRawBody(req);

    const signature =
      req.headers["tiktok-signature"];

    if (
      typeof signature !== "string" ||
      !verifyTikTokSignature(
        rawBody,
        signature
      )
    ) {
      return res.status(401).json({
        success: false,
        error: "Invalid TikTok signature"
      });
    }

    let payload;

    try {
      payload = JSON.parse(
        rawBody.toString("utf8")
      );
    } catch {
      return res.status(400).json({
        success: false,
        error: "Invalid webhook JSON"
      });
    }

    if (
      payload.client_key !==
      requiredEnv("TIKTOK_CLIENT_KEY")
    ) {
      return res.status(403).json({
        success: false,
        error: "Client key mismatch"
      });
    }

    if (
      typeof payload.event !== "string"
    ) {
      return res.status(400).json({
        success: false,
        error: "Missing webhook event"
      });
    }

    let content;

    try {
      content =
        typeof payload.content === "string"
          ? JSON.parse(payload.content)
          : payload.content;
    } catch {
      return res.status(400).json({
        success: false,
        error: "Invalid webhook content"
      });
    }

    // Save verified event for auditing

    const {
      data: auditEvent,
      error: auditError
    } = await supabase
      .from("webhook_events")
      .insert({
        event_type: payload.event,
        payload,
        processed: false
      })
      .select("id")
      .single();

    if (auditError || !auditEvent) {
      throw new Error(
        "Webhook audit insert failed"
      );
    }

    // Non-purchase events should be handled
    // by a refund/reconciliation workflow.

    if (
      payload.event !==
      "minis.trade_order.redeem.success"
    ) {
      return res.status(200).json({
        success: true,
        queued_for_review: true
      });
    }

    if (
      !content ||
      typeof content.order_id !== "string" ||
      typeof content.trade_order_id !==
        "string" ||
      typeof content.is_sandbox !==
        "boolean"
    ) {
      return res.status(400).json({
        success: false,
        error: "Incomplete payment event"
      });
    }

    // Separate test and production payments

    if (
      content.is_sandbox !== sandboxMode()
    ) {
      return res.status(409).json({
        success: false,
        error: "Payment environment mismatch"
      });
    }

    // Atomic payment fulfillment

    const {
      data: result,
      error: fulfillError
    } = await supabase.rpc(
      "fulfill_order",
      {
        p_order_id: content.order_id,
        p_trade_order_id:
          content.trade_order_id,
        p_is_sandbox:
          content.is_sandbox,
        p_open_id:
          payload.user_openid || ""
      }
    );

    if (fulfillError) {
      throw new Error(
        "Could not fulfill payment"
      );
    }

    const { error: processedError } =
      await supabase
        .from("webhook_events")
        .update({
          processed: true
        })
        .eq("id", auditEvent.id);

    if (processedError) {
      throw processedError;
    }

    return res.status(200).json({
      success: true,
      status: result
    });

  } catch (error) {
    console.error(
      "Webhook processing failed",
      error instanceof Error
        ? error.name
        : "Unknown error"
    );

    return res.status(500).json({
      success: false,
      error: "Webhook processing failed"
    });
  }
}