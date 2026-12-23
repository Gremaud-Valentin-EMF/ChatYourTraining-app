/** Lance la synchronisation Garmin depuis le navigateur, lot après lot. */
export interface SyncProgress {
  synced: number;
  healthDays: number;
  remaining: number;
}

export class GarminSyncRequestError extends Error {
  constructor(
    message: string,
    readonly needsReconnect: boolean
  ) {
    super(message);
  }
}

/** Garde-fou : largement assez pour 120 jours d'historique. */
const MAX_BATCHES = 20;

export async function runGarminSync(
  onProgress?: (progress: SyncProgress) => void
): Promise<SyncProgress> {
  const total: SyncProgress = { synced: 0, healthDays: 0, remaining: 0 };
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const response = await fetch("/api/sync/garmin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new GarminSyncRequestError(
        data.error ?? "Garmin indisponible, les données peuvent ne pas être à jour",
        data.code === "reconnect"
      );
    }
    total.synced += data.synced ?? 0;
    total.healthDays += data.healthDays ?? 0;
    total.remaining = data.remaining ?? 0;
    onProgress?.({ ...total });
    if (data.done) return total;
  }
  return total;
}
