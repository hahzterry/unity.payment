import type {
  VercelRequest,
  VercelResponse
} from "@vercel/node";

import {
  supabase,
  createSessionToken,
  handleCors,
  handleError,
  HttpError
} from "../../lib/supabase.js";

import {
  exchangeTikTokCode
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

  try {
    const code = req.body?.code;

    if (
      typeof code !== "string" ||
      !code.trim() ||
      code.length > 4096
    ) {
      throw new HttpError(
        400,
        "TikTok authorization code required"
      );
    }

    const tokens =
      await exchangeTikTokCode(code);

    const expiresAt = new Date(
      Date.now() +
      Number(tokens.expires_in) * 1000
    ).toISOString();

    const { data: player, error } =
      await supabase
        .from("players")
        .upsert(
          {
            open_id: tokens.open_id,
            access_token:
              tokens.access_token,
            refresh_token:
              tokens.refresh_token || null,
            token_expires_at: expiresAt,
            updated_at:
              new Date().toISOString()
          },
          {
            onConflict: "open_id"
          }
        )
        .select("id")
        .single();

    if (error || !player) {
      throw new Error(
        "Could not create player"
      );
    }

    const sessionToken =
      createSessionToken(player.id);

    return res.status(200).json({
      success: true,
      player_id: player.id,
      session_token: sessionToken,
      expires_in: 43200
    });

  } catch (error) {
    return handleError(res, error);
  }
}