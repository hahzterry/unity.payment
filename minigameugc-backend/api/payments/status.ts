import type {
  VercelRequest,
  VercelResponse
} from "@vercel/node";

import {
  supabase,
  requirePlayer,
  sandboxMode,
  handleCors,
  handleError,
  HttpError
} from "../../lib/supabase.js";

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  if (handleCors(req, res)) return;

  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed"
    });
  }

  try {
    const playerId = requirePlayer(req);

    const orderId = req.query.order_id;

    if (
      typeof orderId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        .test(orderId)
    ) {
      throw new HttpError(
        400,
        "Valid order_id is required"
      );
    }

    // Player can only view their own order

    const {
      data: order,
      error: orderError
    } = await supabase
      .from("orders")
      .select(`
        id,
        game_id,
        item_key,
        product_name,
        beans,
        reward_amount,
        status,
        is_sandbox,
        created_at,
        fulfilled_at
      `)
      .eq("id", orderId)
      .eq("player_id", playerId)
      .eq("is_sandbox", sandboxMode())
      .maybeSingle();

    if (orderError) {
      throw orderError;
    }

    if (!order) {
      throw new HttpError(
        404,
        "Order not found"
      );
    }

    const {
      data: inventory,
      error: inventoryError
    } = await supabase
      .from("inventory")
      .select("balance")
      .eq("player_id", playerId)
      .eq("game_id", order.game_id)
      .eq("item_key", order.item_key)
      .eq("is_sandbox", order.is_sandbox)
      .maybeSingle();

    if (inventoryError) {
      throw inventoryError;
    }

    const fulfilled =
      order.status === "FULFILLED";

    return res.status(200).json({
      success: true,
      order_id: order.id,
      game_id: order.game_id,
      product_name: order.product_name,
      status: order.status,
      fulfilled,
      item_key: order.item_key,
      reward_amount:
        fulfilled ? order.reward_amount : 0,
      balance:
        inventory?.balance || 0,
      sandbox: order.is_sandbox,
      fulfilled_at: order.fulfilled_at
    });

  } catch (error) {
    return handleError(res, error);
  }
}