import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  acquireSyncLock,
  releaseSyncLock,
  SyncLockError,
  type SyncState,
} from "@/lib/integrations/sync-helpers";
import { openGarminProvider, readSyncConfig } from "@/lib/integrations/garmin/session";
import { syncGarmin } from "@/lib/integrations/garmin/sync";
import { GarminAuthError, GarminRateLimitError } from "@/lib/integrations/garmin/provider";
import { recomputeAndStoreTrainingLoad } from "@/lib/calculations/persist-training-load";
import { safeTimezone, todayIn } from "@/lib/dates";

export const maxDuration = 60;
/** Marge pour terminer l'activité en cours et recalculer la charge. */
const BUDGET_MS = 35_000;

export async function POST(request: Request) {
  const startedAt = Date.now();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const today = todayIn(safeTimezone(body?.timezone));

  const { data: integration } = await supabase
    .from("integrations")
    .select("*")
    .eq("user_id", user.id)
    .eq("provider", "garmin")
    .maybeSingle();
  if (!integration?.is_active) {
    return NextResponse.json({ error: "Garmin n'est pas connecté." }, { status: 400 });
  }

  let state: SyncState;
  try {
    state = await acquireSyncLock(
      supabase,
      integration.id,
      "garmin",
      integration.sync_errors as SyncState | null
    );
  } catch (error) {
    if (error instanceof SyncLockError) {
      return NextResponse.json({ error: "Synchronisation déjà en cours" }, { status: 409 });
    }
    throw error;
  }

  let failure: string | undefined;
  try {
    const result = await syncGarmin({
      supabase,
      userId: user.id,
      provider: openGarminProvider(supabase, integration),
      state,
      config: readSyncConfig(integration.sync_config),
      today,
      deadline: startedAt + BUDGET_MS,
    });
    if (result.done) {
      await supabase
        .from("integrations")
        .update({ last_sync_at: new Date().toISOString() })
        .eq("id", integration.id);
    }
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    failure = error instanceof Error ? error.message : "Erreur inconnue";
    console.error("Garmin sync:", failure);
    if (error instanceof GarminAuthError) {
      return NextResponse.json(
        { error: "La connexion Garmin a expiré. Reconnecte ton compte.", code: "reconnect" },
        { status: 401 }
      );
    }
    if (error instanceof GarminRateLimitError) {
      return NextResponse.json(
        { error: "Garmin limite les requêtes. Réessaie dans une heure.", code: "rate_limit" },
        { status: 429 }
      );
    }
    return NextResponse.json(
      { error: "Garmin indisponible, les données peuvent ne pas être à jour" },
      { status: 503 }
    );
  } finally {
    // Même après une erreur, ce qui a été importé doit compter dans la charge.
    await recomputeAndStoreTrainingLoad(supabase, user.id).catch(() => undefined);
    await releaseSyncLock(supabase, integration.id, state, {
      success: !failure,
      errorMessage: failure,
    });
  }
}
