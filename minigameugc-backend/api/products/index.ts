import type {
  VercelRequest,
  VercelResponse
} from "@vercel/node";

import {
  supabase,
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
    const gameId = req.query.game_id;

    if (
      typeof gameId !== "string" ||
      !gameId ||
      gameId.length > 100
    ) {
      throw new HttpError(
        400,
        "game_id is required"
      );
    }

    const { data: game, error: gameError } =
      await supabase
        .from("games")
        .select("id, name")
        .eq("id", gameId)
        .eq("active", true)
        .maybeSingle();

    if (gameError) {
      throw gameError;
    }

    if (!game) {
      throw new HttpError(
        404,
        "Game not found"
      );
    }

    const { data: products, error } =
      await supabase
        .from("products")
        .select(`
          id,
          sku,
          name,
          description,
          beans,
          item_key,
          reward_amount,
          image_url
        `)
        .eq("game_id", gameId)
        .eq("active", true)
        .order("beans", {
          ascending: true
        });

    if (error) {
      throw error;
    }

    return res.status(200).json({
      success: true,
      game,
      currency: "BEANS",
      products: products || []
    });

  } catch (error) {
    return handleError(res, error);
  }
}