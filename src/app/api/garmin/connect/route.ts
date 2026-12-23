import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  GarminPersonalClient,
  parseGarminTokens,
  type GarminTokens,
} from "@/lib/integrations/garmin/personal-client";
import {
  GarminAuthError,
  GarminRateLimitError,
} from "@/lib/integrations/garmin/provider";
import { tokenColumns } from "@/lib/integrations/garmin/session";

const MAX_TOKEN_LENGTH = 20_000;

/** Enregistre le jeton produit par scripts/garmin-login.py, après vérification. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const token = body?.token;
  if (typeof token !== "string" || !token.trim() || token.length > MAX_TOKEN_LENGTH) {
    return NextResponse.json({ error: "Colle le jeton affiché par le script." }, { status: 400 });
  }

  try {
    let current: GarminTokens = parseGarminTokens(token);
    tokenColumns(current); // vérifie la clé de chiffrement avant de consommer le jeton
    const client = new GarminPersonalClient(current, async (next) => {
      current = next;
    });
    let failure: unknown = null;
    try {
      await client.getDisplayName();
    } catch (error) {
      failure = error;
    }
    if (failure instanceof GarminAuthError) throw failure;

    // Garmin limité ou indisponible : le jeton est peut-être bon (et a pu être
    // renouvelé), on l'enregistre donc et la synchro le vérifiera.
    const { data: previous } = await supabase
      .from("integrations")
      .select("sync_config")
      .eq("user_id", user.id)
      .eq("provider", "garmin")
      .maybeSingle();
    const { error } = await supabase.from("integrations").upsert(
      {
        user_id: user.id,
        provider: "garmin",
        ...tokenColumns(current),
        is_active: true,
        sync_config: {
          ...((previous?.sync_config as object | null) ?? {}),
          di_client_id: current.clientId,
        },
      },
      { onConflict: "user_id,provider" }
    );
    if (error) {
      console.error("Garmin connect: enregistrement impossible", error.code);
      return NextResponse.json(
        { error: "La connexion n'a pas pu être enregistrée. Réessaie dans un instant." },
        { status: 500 }
      );
    }
    return NextResponse.json({
      success: true,
      verified: failure === null,
      message:
        failure === null
          ? "Garmin connecté."
          : "Jeton enregistré, mais Garmin ne répond pas pour l'instant. Lance la synchronisation plus tard.",
    });
  } catch (error) {
    if (error instanceof GarminAuthError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof GarminRateLimitError) {
      return NextResponse.json({ error: error.message }, { status: 429 });
    }
    console.error("Garmin connect:", error instanceof Error ? error.message : "erreur");
    return NextResponse.json(
      { error: "La connexion a échoué. Vérifie la configuration du serveur." },
      { status: 500 }
    );
  }
}

/**
 * Supprime les jetons ; les activités et mesures importées sont conservées.
 * Cet accès personnel n'offre pas de révocation à distance connue.
 */
export async function DELETE() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const { error } = await supabase
    .from("integrations")
    .delete()
    .eq("user_id", user.id)
    .eq("provider", "garmin");
  if (error) {
    return NextResponse.json(
      { error: "La déconnexion a échoué. Réessaie dans un instant." },
      { status: 500 }
    );
  }
  return NextResponse.json({ success: true });
}
