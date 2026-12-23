import { describe, expect, it, vi } from "vitest";
import {
  findCrossSourceDuplicate,
  mapGarminActivity,
  mapGarminDay,
  mapGarminSport,
  parseGarminStreams,
} from "@/lib/integrations/garmin/mappers";
import { GarminPersonalClient, parseGarminTokens } from "@/lib/integrations/garmin/personal-client";
import { GarminRateLimitError, type GarminActivity, type GarminProvider } from "@/lib/integrations/garmin/provider";
import { syncGarmin } from "@/lib/integrations/garmin/sync";
import { fakeSupabase } from "./fake-supabase";

const jwt = (exp: number, extra = {}) =>
  `x.${Buffer.from(JSON.stringify({ exp, client_id: "CID", ...extra })).toString("base64url")}.y`;
const future = Math.floor(Date.now() / 1000) + 7200;
const past = Math.floor(Date.now() / 1000) - 10;
const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status });

const run: GarminActivity = {
  activityId: 42,
  activityName: "Footing",
  startTimeLocal: "2026-12-20 23:30:00",
  startTimeGMT: "2026-12-20 22:30:00",
  activityType: { typeKey: "trail_running" },
  distance: 10_000,
  duration: 3000,
  elapsedDuration: 3100,
  averageHR: 150,
  maxHR: 172,
  elevationGain: 120.4,
};

describe("mappers Garmin", () => {
  it.each([
    ["running", "running"], ["treadmill_running", "running"], ["road_biking", "cycling"],
    ["indoor_cycling", "cycling"], ["mountain_biking", "mountain-biking"], ["hiking", "hiking"],
    ["casual_walking", "walking"], ["resort_skiing_snowboarding_ws", "alpine-skiing"],
    ["cross_country_skiing_ws", "cross-country-skiing"], ["skate_skiing_ws", "cross-country-skiing"],
    ["strength_training", "strength"], ["wakeboarding_v2", "other"], ["motorcycling_v2", "other"],
    ["lap_swimming", "other"], [undefined, "other"],
  ])("sport %s → %s", (key, sport) => expect(mapGarminSport(key)).toBe(sport));

  it("garde la date locale et l'instant réel", () => {
    const { data } = mapGarminActivity(run, {}, { thresholdPacePerKm: 300 });
    expect(data.scheduled_date).toBe("2026-12-20");
    expect(data.completed_date).toBe("2026-12-20T22:30:00.000Z");
    expect(data).toMatchObject({ actual_duration_minutes: 50, actual_distance_km: 10, external_id: "42" });
    // Allure = seuil → IF 1 ; 3100 s × coefficient calibré du projet (110/h) = 95
    expect(data.tss_type).toBe("rtss");
    expect(data.tss).toBe(95);
  });

  it("n'invente aucun TSS sans seuil", () => {
    const { data } = mapGarminActivity(run, {}, {});
    expect(data.tss).toBe(0);
    expect(data.tss_type).toBe("estimated");
  });

  it("ne conserve ni position ni identité", () => {
    const { data } = mapGarminActivity(
      { ...run, startLatitude: 46.8, ownerFullName: "X" } as GarminActivity, {}, {}
    );
    expect(JSON.stringify(data.raw_data)).not.toMatch(/46\.8|owner|atitude/);
  });

  it("aligne les flux, comble les trous et ignore les temps en double", () => {
    const s = parseGarminStreams({
      metricDescriptors: [
        { key: "directHeartRate", metricsIndex: 2 }, { key: "directTimestamp", metricsIndex: 0 },
        { key: "sumDistance", metricsIndex: 1 }, { key: "directPower", metricsIndex: 3 },
      ],
      activityDetailMetrics: [
        { metrics: [1000, 0, null, 0] }, { metrics: [3000, 5, 120, 0] }, { metrics: [3000, 5, 121, 0] },
        { metrics: [6000, 14, 125, 0] }, { metrics: [9000, 22, null, 0] },
      ],
    });
    expect(s.time).toEqual([0, 2, 5, 8]);
    expect(s.heartrate).toEqual([120, 120, 125, 125]);
    expect(s.distance).toEqual([0, 5, 14, 22]);
    expect(s.power).toBeUndefined();
  });

  it("santé : priorité Training Readiness, puis Body Battery, sans zéro inventé", () => {
    const base = { sleep: null, hrv: null, readiness: null };
    expect(mapGarminDay({ ...base, summary: null })).toBeNull();
    expect(mapGarminDay({ ...base, summary: { averageStressLevel: -1, totalSteps: 0 } })).toBeNull();
    const bb = { bodyBatteryAtWakeTime: 62, bodyBatteryHighestValue: 70, averageStressLevel: 31 };
    expect(mapGarminDay({ ...base, summary: bb })).toMatchObject({
      recovery_score: 62, recovery_source: "body_battery_wake", avg_stress: 31,
    });
    expect(mapGarminDay({ ...base, summary: bb, readiness: { score: 48 } })).toMatchObject({
      recovery_score: 48, recovery_source: "training_readiness",
    });
    const slept = mapGarminDay({
      ...base, summary: null, hrv: { hrvSummary: { lastNightAvg: 58 } },
      sleep: { dailySleepDTO: { sleepTimeSeconds: 27000, deepSleepSeconds: 3600, sleepScores: { overall: { value: 81 } } } },
    });
    expect(slept).toEqual({ hrv_ms: 58, sleep_duration_minutes: 450, sleep_deep_minutes: 60, sleep_score: 81 });
  });

  it("détecte la même séance venue de Strava", () => {
    const { data } = mapGarminActivity(run, {}, {});
    const strava = { id: "a", source: "strava", external_id: "9", completed_date: "2026-12-20T22:31:00+00:00", actual_duration_minutes: 48 };
    expect(findCrossSourceDuplicate(data, [strava])?.id).toBe("a");
    expect(findCrossSourceDuplicate(data, [{ ...strava, completed_date: "2026-12-20T18:00:00Z" }])).toBeNull();
    expect(findCrossSourceDuplicate(data, [{ ...strava, actual_duration_minutes: 10 }])).toBeNull();
  });
});

describe("client Garmin", () => {
  it("lit le jeton du script et refuse le reste", () => {
    const token = JSON.stringify({ di_token: jwt(future), di_refresh_token: "r" });
    expect(parseGarminTokens(token)).toMatchObject({ refreshToken: "r", clientId: "CID" });
    expect(() => parseGarminTokens("bonjour")).toThrow(/valide/);
    expect(() => parseGarminTokens('{"di_token":"a"}')).toThrow(/incomplet/);
  });

  it("renouvelle une seule fois en parallèle et enregistre avant d'appeler l'API", async () => {
    const order: string[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes("diauth")) {
        order.push("refresh");
        expect(String(init?.body)).toContain("refresh_token=r1");
        return json({ access_token: jwt(future), refresh_token: "r2" });
      }
      order.push("api");
      return String(url).includes("socialProfile") ? json({ displayName: "me" }) : json({}, 404);
    });
    const saved: string[] = [];
    const c = new GarminPersonalClient(
      { accessToken: jwt(past), refreshToken: "r1", clientId: "CID" },
      async (t) => { order.push("save"); saved.push(t.refreshToken); },
      fetchMock as typeof fetch
    );
    await Promise.all([c.listActivities("2026-12-01", "2026-12-02").catch(() => 0), c.getDisplayName()]);
    expect(saved).toEqual(["r2"]);
    expect(order.slice(0, 2)).toEqual(["refresh", "save"]);
    expect(await c.getDayHealth("2026-12-20")).toEqual({ summary: null, sleep: null, hrv: null, readiness: null });
  });

  it("s'arrête net sur 429", async () => {
    const f = vi.fn(async () => json({}, 429));
    const c = new GarminPersonalClient({ accessToken: jwt(future), refreshToken: "r", clientId: "C" }, async () => {}, f as unknown as typeof fetch);
    await expect(c.getDisplayName()).rejects.toBeInstanceOf(GarminRateLimitError);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("synchronisation Garmin", () => {
  const provider = (activities: GarminActivity[]): GarminProvider => ({
    getDisplayName: async () => "me",
    listActivities: async () => activities,
    getActivityDetails: async () => null,
    getDayHealth: async (d) => ({ summary: d === "2026-12-22" ? { bodyBatteryAtWakeTime: 80 } : null, sleep: null, hrv: null, readiness: null }),
  });
  const args = (db: ReturnType<typeof fakeSupabase>, activities: GarminActivity[], state = {}) => ({
    supabase: db.client, userId: "u", provider: provider(activities), state,
    config: { activities: true, health: true }, today: "2026-12-23", deadline: Date.now() + 10_000,
  });
  const seed = () => fakeSupabase({
    sports: [{ id: "s-run", name: "running" }, { id: "s-other", name: "other" }],
    physiological_data: [], users: [{ id: "u", gender: null }], user_sports: [],
    activities: [{ id: "plan", user_id: "u", sport_id: "s-run", scheduled_date: "2026-12-20", status: "planned", external_id: null, planned_duration_minutes: 55, raw_data: { _manual: { planned_tss: 50 } } }],
    daily_metrics: [{ id: "m", user_id: "u", date: "2026-12-22", mood: 4, source: "manual" }],
  });

  it("apparie au planning, garde le ressenti et ne duplique rien au 2e passage", async () => {
    const db = seed();
    const other = { ...run, activityId: 43, startTimeLocal: "2026-12-21 08:00:00", startTimeGMT: "2026-12-21 07:00:00" };
    const state: Record<string, never> = {};
    const first = await syncGarmin(args(db, [run, other], state));
    expect(first).toMatchObject({ synced: 2, matchedToPlan: 1, done: true, healthDays: 1 });
    expect(db.tables.activities).toHaveLength(2);
    expect(db.tables.activities[0]).toMatchObject({ id: "plan", status: "completed", source: "garmin" });
    expect(db.tables.activities[0].raw_data._manual.planned_tss).toBe(50);
    expect(db.tables.daily_metrics[0]).toMatchObject({ mood: 4, recovery_score: 80, source: "garmin" });
    const second = await syncGarmin(args(db, [run, other], state));
    expect(second).toMatchObject({ synced: 0, skipped: 2 });
    expect(db.tables.activities).toHaveLength(2);
  });

  it("s'interrompt à l'échéance et signale le reste", async () => {
    const r = await syncGarmin({ ...args(seed(), [run]), deadline: Date.now() - 1 });
    expect(r.done).toBe(false);
    expect(r.remaining).toBeGreaterThan(0);
  });
});
