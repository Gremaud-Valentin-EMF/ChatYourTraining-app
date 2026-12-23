import { describe, expect, it } from "vitest";
import { extendTrainingLoad } from "@/lib/calculations/training-load";
import {
  calculateNormalizedGradedPace,
  calculateNormalizedHeartRate,
  calculateNormalizedPower,
} from "@/lib/calculations/streams";
import { getLoadAlert, isTooHardToday, pickActiveObjective, summarizeWeek, upcomingObjectives } from "@/lib/dashboard";
import { addDays, daysBetween, mondayOf, todayIn } from "@/lib/dates";
import { assessOutdoorFeasibility, transformForecast } from "@/lib/integrations/weather";
import { validateObjective } from "@/lib/objectives";
import { canMarkDone, completedTss, getPlannedTss, rpeUpdate, validateSession } from "@/lib/sessions";

const T = "2026-06-17";

describe("dates", () => {
  it("jour vu par l'athlète autour de minuit", () => {
    const now = new Date("2026-06-16T22:30:00Z");
    expect(todayIn("Europe/Paris", now)).toBe(T);
    expect(todayIn("America/New_York", now)).toBe("2026-06-16");
    expect(todayIn("fuseau/inconnu", now)).toBe(T);
  });
  it("changement d'heure et semaine", () => {
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
    expect(mondayOf("2026-06-21")).toBe("2026-06-15");
  });
});

describe("objectifs (US-06)", () => {
  const a = (event_date: string) => ({ event_date, priority: "A" });
  it("date future obligatoire", () => {
    expect(validateObjective({ event_date: T, priority: "B" }, [], T)).toMatch(/date future/);
    expect(validateObjective({ event_date: addDays(T, 1), priority: "B" }, [], T)).toBeNull();
  });
  it("2 objectifs A par année civile", () => {
    const two = [a("2026-08-01"), a("2026-09-01")];
    expect(validateObjective({ event_date: "2026-10-01", priority: "A" }, two, T)).toMatch(/que 2 objectifs/);
    expect(validateObjective({ event_date: "2027-03-01", priority: "A" }, two, T)).toBeNull();
    expect(validateObjective({ event_date: "2026-10-01", priority: "B" }, two, T)).toBeNull();
  });
});

describe("séances (US-14, 19 à 21)", () => {
  const form = { plannedDate: "", realizedDate: "", duration: "60" };
  it("messages de validation", () => {
    expect(validateSession({ ...form, realizedDate: addDays(T, 1) }, T)).toMatch(/dans le futur/);
    expect(validateSession({ ...form, plannedDate: addDays(T, -1) }, T)).toMatch(/date future/);
    expect(validateSession({ ...form, realizedDate: T, duration: "0" }, T)).toMatch(/supérieure à 0/);
    expect(validateSession({ ...form, plannedDate: T }, T)).toBeNull();
  });
  it("marquer comme fait : manquée oui, future non", () => {
    expect(canMarkDone({ status: "skipped", scheduled_date: addDays(T, -2) }, T)).toBe(true);
    expect(canMarkDone({ status: "planned", scheduled_date: addDays(T, 1) }, T)).toBe(false);
    expect(canMarkDone({ status: "completed", scheduled_date: T }, T)).toBe(false);
  });
  it("charge d'une séance validée", () => {
    const base = { durationMinutes: 60, expectedRpe: 7, plannedTss: 75 };
    expect(completedTss({ ...base, rpe: null })).toEqual({ tss: 75, type: "rpe" });
    expect(completedTss({ ...base, rpe: 9 }).tss).toBeGreaterThan(75);
    expect(completedTss({ durationMinutes: null, rpe: null, expectedRpe: null, plannedTss: null })).toEqual({ tss: 0, type: "estimated" });
  });
  it("le RPE ne remplace pas une charge mesurée", () => {
    const a = { actual_duration_minutes: 60, planned_duration_minutes: null };
    expect(rpeUpdate({ ...a, tss_type: "rtss" }, 8)).toEqual({ rpe: 8 });
    expect(rpeUpdate({ ...a, tss_type: "estimated" }, 8).tss).toBeGreaterThan(0);
  });
  it("charge prévue distincte de la charge réalisée", () => {
    expect(getPlannedTss({ status: "completed", tss: 90, manual: { planned_tss: 70 } })).toBe(70);
    expect(getPlannedTss({ status: "completed", tss: 90 })).toBeNull();
    expect(getPlannedTss({ status: "planned", tss: 50 })).toBe(50);
  });
});

describe("tableau de bord", () => {
  it("bandeaux TSB (US-16)", () => {
    expect(getLoadAlert(-35)).toMatchObject({ level: "danger" });
    expect(getLoadAlert(-15)).toMatchObject({ level: "info" });
    expect(getLoadAlert(-5)).toBeNull();
    expect(getLoadAlert(null)).toBeNull();
  });
  it("récupération basse et séance intense", () => {
    expect(isTooHardToday(28, { intensity: "threshold", status: "planned" })).toBe(true);
    expect(isTooHardToday(28, { intensity: "endurance", status: "planned" })).toBe(false);
    expect(isTooHardToday(null, { intensity: "threshold", status: "planned" })).toBe(false);
  });
  it("objectif actif : A avant un B plus proche ; J-7", () => {
    const o = [
      { event_date: addDays(T, 5), priority: "B" }, { event_date: addDays(T, 30), priority: "A" },
      { event_date: addDays(T, -1), priority: "A" }, { event_date: null, priority: "A" },
    ];
    expect(pickActiveObjective(o, T)).toBe(o[1]);
    expect(upcomingObjectives([...o, { event_date: addDays(T, 6), priority: "A" }], T).map((x) => x.days)).toEqual([6]);
  });
  it("semaine : prévu, réalisé, volume du profil", () => {
    const w = summarizeWeek([
      { status: "completed", planned_duration_minutes: 60, actual_duration_minutes: 50, tss: 45, planned_tss: 60 },
      { status: "planned", planned_duration_minutes: 90, actual_duration_minutes: null, tss: null, planned_tss: 75 },
    ], 5, 40);
    expect(w).toEqual({ completedMinutes: 50, completedTss: 45, completedSessions: 1, targetMinutes: 300, targetTss: 135, targetSessions: 2 });
  });
});

describe("charge", () => {
  it("se prolonge jusqu'à aujourd'hui sans séance", () => {
    const s = extendTrainingLoad([{ date: addDays(T, -2), ctl: 42, atl: 70, tsb: -10 }], T);
    expect(s).toHaveLength(3);
    expect(s[1]).toEqual({ date: addDays(T, -1), ctl: 41, atl: 60, tsb: -28 });
    expect(extendTrainingLoad([], T)).toEqual([]);
  });
  // Valeurs figées : l'extraction depuis l'ancien module ne doit rien changer.
  it("valeurs normalisées constantes", () => {
    const time = Array.from({ length: 600 }, (_, i) => i * 2);
    const wave = (base: number, amp: number) => time.map((t) => Math.round(base + amp * Math.sin(t / 60)));
    const distance = time.map((t) => t * 3.2);
    expect({
      hr: calculateNormalizedHeartRate(wave(150, 12), time),
      power: calculateNormalizedPower(wave(200, 60), time),
      pace: calculateNormalizedGradedPace(time, distance, time.map((t) => t * 0.05)),
    }).toMatchInlineSnapshot(`
      {
        "hr": 151,
        "pace": 299.5,
        "power": 213,
      }
    `);
  });
});

describe("météo", () => {
  it("jours locaux et vent en km/h", () => {
    const at = (iso: string, wind: number) => ({
      dt: Date.parse(iso) / 1000, main: { temp: 15, temp_min: 14, temp_max: 16, feels_like: 15, humidity: 50 },
      wind: { speed: wind }, weather: [{ description: "clair", icon: "01d" }], visibility: 10000,
    });
    const days = transformForecast({ city: { timezone: 7200 }, list: [at("2026-06-16T22:30:00Z", 5), at("2026-06-17T09:00:00Z", 10)] });
    expect(days.map((d) => d.date)).toEqual([T]);
    expect(days[0].wind_speed_kmh).toBeCloseTo(36, 0);
  });
  it("vent fort : vélo déconseillé, course possible", () => {
    const f = assessOutdoorFeasibility(15, 55, 0, 0, 10);
    expect(f.cycling).toBe("deconseille");
    expect(f.running).not.toBe("deconseille");
  });
});
