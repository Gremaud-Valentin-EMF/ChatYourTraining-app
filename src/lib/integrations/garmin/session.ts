/** Ouvre un client Garmin à partir de l'intégration chiffrée en base. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/types/database";
import { decrypt, encrypt } from "@/lib/crypto/tokens";
import { DEFAULT_CLIENT_ID, GarminPersonalClient, tokenExpiry, type GarminTokens } from "./personal-client";
import { GarminApiError, GarminAuthError, type GarminProvider } from "./provider";

type DB = SupabaseClient<Database>;

export function tokenColumns(tokens: GarminTokens) {
  const expiry = tokenExpiry(tokens.accessToken);
  return {
    access_token: encrypt(tokens.accessToken),
    refresh_token: encrypt(tokens.refreshToken),
    token_expires_at: expiry ? new Date(expiry).toISOString() : null,
  };
}

export function openGarminProvider(
  supabase: DB,
  integration: Tables<"integrations">
): GarminProvider {
  if (!integration.refresh_token) {
    throw new GarminAuthError("Jeton Garmin manquant.");
  }
  let accessToken: string;
  let refreshToken: string;
  try {
    accessToken = decrypt(integration.access_token);
    refreshToken = decrypt(integration.refresh_token);
  } catch {
    // Clé de chiffrement changée ou jeton altéré : seule une reconnexion aide.
    throw new GarminAuthError("Jeton Garmin illisible.");
  }
  const config = integration.sync_config as { di_client_id?: string } | null;
  const tokens: GarminTokens = {
    accessToken,
    refreshToken,
    clientId: config?.di_client_id || DEFAULT_CLIENT_ID,
  };

  return new GarminPersonalClient(tokens, async (next) => {
    // L'ancien jeton vient d'être consommé : l'échec d'enregistrement est grave.
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, error } = await supabase
        .from("integrations")
        .update(tokenColumns(next))
        .eq("id", integration.id)
        .select("id");
      if (!error && data?.length) return;
    }
    throw new GarminApiError("Le nouveau jeton Garmin n'a pas pu être enregistré.");
  });
}

/** Réglages de synchronisation (les clés techniques sont préservées). */
export function readSyncConfig(config: Json | null) {
  const c = (config && typeof config === "object" && !Array.isArray(config) ? config : {}) as {
    [key: string]: Json | undefined;
  };
  return { activities: c.activities !== false, health: c.health !== false };
}
