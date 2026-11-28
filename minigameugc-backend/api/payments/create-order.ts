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

import {
  createTikTokOrder,
  refreshTikTokToken
} from "../../lib/tiktok.js";

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  if (handleCors(req, res)) return;

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed"
    });
  }

  let internalOrderId: string | null = null;

  try {
    const playerId = requirePlayer(req);

    const gameId = req.body?.game_id;
    const sku = req.body?.sku;

    if (
      typeof gameId !== "string" ||
      typeof sku !== "string" ||
      !gameId ||
      !sku ||
      gameId.length > 100 ||
      sku.length > 100
    ) {
      throw new HttpError(
        400,
        "game_id and sku are required"
      );
    }

    // Verify game

    const { data: game, error: gameError } =
      await supabase
        .from("games")
        .select("id")
        .eq("id", gameId)
        .eq("active", true)
        .maybeSingle();

    if (gameError) throw gameError;

    if (!game) {
      throw new HttpError(
        404,
        "Game not found"
      );
    }

    // Retrieve server-controlled product price

    const {
      data: product,
      error: productError
    } = await supabase
      .from("products")
      .select("*")
      .eq("game_id", gameId)
      .eq("sku", sku)
      .eq("active", true)
      .maybeSingle();

    if (productError) {
      throw productError;
    }

    if (!product) {
      throw new HttpError(
        404,
        "Product not found"
      );
    }

    // Retrieve player

    const {
      data: player,
      error: playerError
    } = await supabase
      .from("players")
      .select("*")
      .eq("id", playerId)
      .maybeSingle();

    if (playerError) {
      throw playerError;
    }

    if (!player) {
      throw new HttpError(
        401,
        "Player not found"
      );
    }

    let accessToken =
      player.access_token;

    // Refresh TikTok token when necessary

    if (
      new Date(
        player.token_expires_at
      ).getTime() <=
      Date.now() + 60000
    ) {
      if (!player.refresh_token) {
        throw new HttpError(
          401,
          "TikTok login required"
        );
      }

      const refreshed =
        await refreshTikTokToken(
          player.refresh_token
        );

      if (
        refreshed.open_id !==
        player.open_id
      ) {
        throw new HttpError(
          401,
          "TikTok identity mismatch"
        );
      }

      accessToken =
        refreshed.access_token;

      const { error: refreshError } =
        await supabase
          .from("players")
          .update({
            access_token:
              refreshed.access_token,
            refresh_token:
              refreshed.refresh_token ||
              player.refresh_token,
            token_expires_at: new Date(
              Date.now() +
              Number(refreshed.expires_in)
                * 1000
            ).toISOString(),
            updated_at:
              new Date().toISOString()
          })
          .eq("id", playerId);

      if (refreshError) {
        throw refreshError;
      }
    }

    // Create internal order

    const {
      data: order,
      error: orderError
    } = await supabase
      .from("orders")
      .insert({
        player_id: playerId,
        game_id: gameId,
        product_id: product.id,
        product_name: product.name,
        item_key: product.item_key,
        beans: product.beans,
        reward_amount:
          product.reward_amount,
        status: "CREATING",
        is_sandbox: sandboxMode()
      })
      .select("id")
      .single();

    if (orderError || !order) {
      throw new Error(
        "Could not create internal order"
      );
    }

    internalOrderId = order.id;

    // Create TikTok trade order

    const tiktokOrder =
      await createTikTokOrder(
        accessToken,
        {
          id: order.id,
          productName: product.name,
          beans: product.beans,
          imageUrl: product.image_url
        }
      );

    // Persist trade order before returning it

    const { error: updateError } =
      await supabase
        .from("orders")
        .update({
          trade_order_id:
            tiktokOrder.trade_order_id,
          status: "PENDING",
          updated_at:
            new Date().toISOString()
        })
        .eq("id", order.id)
        .eq("status", "CREATING");

    if (updateError) {
      throw updateError;
    }

    return res.status(200).json({
      success: true,
      order_id: order.id,
      trade_order_id:
        tiktokOrder.trade_order_id,
      product_name: product.name,
      token_type: "BEANS",
      token_amount: product.beans,
      status: "PENDING"
    });

  } catch (error) {
    if (internalOrderId) {
      await supabase
        .from("orders")
        .update({
          status: "FAILED",
          updated_at:
            new Date().toISOString()
        })
        .eq("id", internalOrderId)
        .eq("status", "CREATING");
    }

    return handleError(res, error);
  }
}