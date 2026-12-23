/**
 * Accès PERSONNEL à Garmin Connect (non officiel).
 *
 * Utilise les mêmes points d'accès que l'application mobile Garmin Connect.
 * Protocole repris de python-garminconnect (licence MIT) :
 * https://github.com/cyberjunky/python-garminconnect
 *
 * - Garmin peut changer ou bloquer cet accès sans préavis.
 * - Le mot de passe n'est jamais connu de l'application : le jeton est produit
 *   en local par scripts/garmin-login.py.
 * - Le jeton de renouvellement est à usage unique : le nouveau doit être
 *   enregistré AVANT tout autre appel (callback onTokens).
 */
import {
  GarminApiError,
  GarminAuthError,
  GarminRateLimitError,
  type GarminActivity,
  type GarminActivityDetails,
  type GarminDailySummary,
  type GarminDayHealth,
  type GarminHrv,
  type GarminProvider,
  type GarminReadiness,
  type GarminSleep,
} from "./provider";

const API_BASE = "https://connectapi.garmin.com";
const TOKEN_URL = "https://diauth.garmin.com/di-oauth2-service/oauth/token";
export const DEFAULT_CLIENT_ID = "GARMIN_CONNECT_MOBILE_ANDROID_DI";
const REQUEST_TIMEOUT_MS = 20_000;
const REFRESH_MARGIN_MS = 15 * 60_000;
const ACTIVITY_PAGE_SIZE = 100;
const MAX_ACTIVITY_PAGES = 20;

const NATIVE_HEADERS: Record<string, string> = {
  "User-Agent": "GCM-Android-5.23",
  "X-Garmin-User-Agent":
    "com.garmin.android.apps.connectmobile/5.23; ; Google/sdk_gphone64_arm64/google; Android/33; Dalvik/2.1.0",
  "X-Garmin-Paired-App-Version": "10861",
  "X-Garmin-Client-Platform": "Android",
  "X-App-Ver": "10861",
  "X-Lang": "en",
  "X-GCExperience": "GC5",
  "Accept-Language": "en-US,en;q=0.9",
};

export interface GarminTokens {
  accessToken: string;
  refreshToken: string;
  clientId: string;
}

function jwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** Expiration du jeton d'accès (ms epoch), ou null si illisible. */
export function tokenExpiry(accessToken: string): number | null {
  const exp = jwtPayload(accessToken)?.exp;
  return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : null;
}

function clientIdOf(accessToken: string, fallback?: string | null): string {
  const id = jwtPayload(accessToken)?.client_id;
  return typeof id === "string" && id ? id : fallback || DEFAULT_CLIENT_ID;
}

/**
 * Lit le contenu produit par scripts/garmin-login.py (format garmin_tokens.json).
 */
export function parseGarminTokens(input: string): GarminTokens {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(input.trim());
  } catch {
    throw new GarminAuthError("Ce texte n'est pas un jeton Garmin valide.");
  }
  const accessToken = data?.di_token;
  const refreshToken = data?.di_refresh_token;
  if (
    typeof accessToken !== "string" ||
    typeof refreshToken !== "string" ||
    !jwtPayload(accessToken) ||
    !refreshToken
  ) {
    throw new GarminAuthError(
      "Jeton incomplet : relance le script de connexion et copie tout le texte affiché."
    );
  }
  return {
    accessToken,
    refreshToken,
    clientId: clientIdOf(
      accessToken,
      typeof data.di_client_id === "string" ? data.di_client_id : null
    ),
  };
}

export class GarminPersonalClient implements GarminProvider {
  private displayName: string | null = null;
  private refreshing: Promise<void> | null = null;

  constructor(
    private tokens: GarminTokens,
    /** Enregistre les nouveaux jetons. Un échec doit lever une erreur. */
    private readonly onTokens: (tokens: GarminTokens) => Promise<void>,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      // Ne pas recopier l'erreur brute : elle peut contenir l'URL complète.
      throw new GarminApiError(
        `Garmin injoignable (${error instanceof Error ? error.name : "réseau"})`
      );
    }
  }

  /** Un seul renouvellement à la fois : le jeton ne peut servir qu'une fois. */
  private refresh(): Promise<void> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<void> {
    const { clientId, refreshToken } = this.tokens;
    const response = await this.send(TOKEN_URL, {
      method: "POST",
      headers: {
        ...NATIVE_HEADERS,
        Authorization: `Basic ${Buffer.from(`${clientId}:`).toString("base64")}`,
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: refreshToken,
      }).toString(),
    });
    if (response.status === 429) {
      throw new GarminRateLimitError("Garmin limite temporairement les connexions.");
    }
    if (response.status >= 500) {
      throw new GarminApiError("Garmin est momentanément indisponible.", response.status);
    }
    if (!response.ok) {
      throw new GarminAuthError("La connexion Garmin a expiré.");
    }
    const data = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
    };
    if (!data.access_token) {
      throw new GarminAuthError("Garmin n'a pas renvoyé de jeton.");
    }
    const next: GarminTokens = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? refreshToken,
      clientId: clientIdOf(data.access_token, clientId),
    };
    await this.onTokens(next);
    this.tokens = next;
  }

  private async get<T>(
    path: string,
    params: Record<string, string> = {},
    options: { optional?: boolean } = {}
  ): Promise<T | null> {
    const expiry = tokenExpiry(this.tokens.accessToken);
    if (expiry !== null && expiry - Date.now() < REFRESH_MARGIN_MS) {
      await this.refresh();
    }
    const query = new URLSearchParams(params).toString();
    const url = `${API_BASE}${path}${query ? `?${query}` : ""}`;
    const request = () =>
      this.send(url, {
        headers: {
          ...NATIVE_HEADERS,
          Authorization: `Bearer ${this.tokens.accessToken}`,
          Accept: "application/json",
        },
      });

    let response = await request();
    if (response.status === 401) {
      await this.refresh();
      response = await request();
    } else if (response.status >= 500) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      response = await request();
    }

    if (response.status === 429) {
      throw new GarminRateLimitError("Garmin limite temporairement les requêtes.");
    }
    if (response.status === 401) {
      throw new GarminAuthError("Garmin refuse le jeton.");
    }
    if (response.status === 204) return null;
    // Donnée non proposée par la montre ou absente ce jour-là.
    if (options.optional && [400, 403, 404].includes(response.status)) return null;
    if (response.status === 403) {
      throw new GarminApiError("Garmin bloque l'accès depuis ce serveur.", 403);
    }
    if (!response.ok) {
      throw new GarminApiError(`Réponse Garmin inattendue (${response.status}).`, response.status);
    }
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new GarminApiError("Réponse Garmin illisible.", response.status);
    }
  }

  async getDisplayName(): Promise<string> {
    if (this.displayName) return this.displayName;
    const profile = await this.get<{ displayName?: string }>(
      "/userprofile-service/socialProfile"
    );
    if (!profile?.displayName) {
      throw new GarminApiError("Profil Garmin illisible.");
    }
    this.displayName = profile.displayName;
    return this.displayName;
  }

  async listActivities(startDate: string, endDate: string): Promise<GarminActivity[]> {
    const all: GarminActivity[] = [];
    for (let page = 0; page < MAX_ACTIVITY_PAGES; page++) {
      const batch = await this.get<GarminActivity[]>(
        "/activitylist-service/activities/search/activities",
        {
          startDate,
          endDate,
          start: String(page * ACTIVITY_PAGE_SIZE),
          limit: String(ACTIVITY_PAGE_SIZE),
        }
      );
      if (!Array.isArray(batch) || batch.length === 0) break;
      all.push(...batch);
      if (batch.length < ACTIVITY_PAGE_SIZE) break;
    }
    return all;
  }

  getActivityDetails(activityId: number): Promise<GarminActivityDetails | null> {
    return this.get<GarminActivityDetails>(
      `/activity-service/activity/${encodeURIComponent(String(activityId))}/details`,
      { maxChartSize: "2000", maxPolylineSize: "0" },
      { optional: true }
    );
  }

  async getDayHealth(date: string): Promise<GarminDayHealth> {
    const name = encodeURIComponent(await this.getDisplayName());
    const optional = { optional: true };
    const [summary, sleep, hrv, readinessList] = await Promise.all([
      this.get<GarminDailySummary>(
        `/usersummary-service/usersummary/daily/${name}`,
        { calendarDate: date },
        optional
      ),
      this.get<GarminSleep>(
        `/wellness-service/wellness/dailySleepData/${name}`,
        { date, nonSleepBufferMinutes: "60" },
        optional
      ),
      this.get<GarminHrv>(`/hrv-service/hrv/${date}`, {}, optional),
      this.get<GarminReadiness[] | GarminReadiness>(
        `/metrics-service/metrics/trainingreadiness/${date}`,
        {},
        optional
      ),
    ]);
    const list = Array.isArray(readinessList)
      ? readinessList
      : readinessList
        ? [readinessList]
        : [];
    const readiness =
      list.find((r) => r.inputContext === "AFTER_WAKEUP_RESET") ?? list[0] ?? null;
    return { summary, sleep, hrv, readiness };
  }
}
