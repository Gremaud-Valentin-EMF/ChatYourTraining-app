/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
import { addDays } from "@/lib/dates";
import { analyzeStreams, metricTrend, periodTotals, readMetric } from "@/lib/coach/analytics";
import { mergeToolCall, runCoach, MAX_TOOL_ROUNDS } from "@/lib/coach/agent";
import { loadAthleteState, parseAvailability } from "@/lib/coach/athlete-state";
import { buildAlerts, buildDossier, buildWelcome } from "@/lib/coach/dossier";
import { buildPlanFrame, validateAdaptation, validatePlan } from "@/lib/coach/plan-validator";
import { acceptProposal, isApproval } from "@/lib/coach/proposals";
import { assessReadiness } from "@/lib/coach/readiness";
import { hasRedFlag, medicalState } from "@/lib/coach/safety";
import { createToolkit } from "@/lib/coach/tools";
import { computeTarget } from "@/lib/coach/zones";
import { activity, athlete, metric, TODAY, todayMetric, USER, withTsb } from "./coach-fixtures";
import { fakeSupabase } from "./fake-supabase";

const hardToday = () =>
  activity({ status: "planned", intensity: "threshold", title: "Seuil 3x10", minutes: null, planned_minutes: 60, tss: null });
const withToday = (s = athlete()) => ({ ...s, activities: [...s.activities, hardToday()] });

describe("zones", () => {
  it("seuil à 85-88 % d'une VMA de 16 : 4'25 à 4'16/km", () =>
    expect(computeTarget(athlete(), "running", "threshold").pace).toBe("4'25-4'16/km"));
  it("watts depuis la FTP", () => {
    const s = athlete({ sports: [{ slug: "cycling", label: "Vélo", level: null, vma_kmh: null, ftp_watts: 260, threshold_pace_per_km: null, css_per_100m: null }] });
    expect(computeTarget(s, "cycling", "endurance").power).toBe("146-195 W");
  });
  it("sans seuil : RPE seul et seuils manquants", () => {
    const s = athlete({ sports: [], profile: { ...athlete().profile, lthr: null, hr_max: null } });
    const t = computeTarget(s, "running", "threshold");
    expect(t).toMatchObject({ rpe: "7-8", missing: ["VMA ou allure seuil", "FC seuil ou FC max"] });
    expect(t.pace ?? t.heart_rate).toBeUndefined();
  });
});

describe("analyses", () => {
  it("référence personnelle, ancienneté, données insuffisantes", () => {
    const s = todayMetric(athlete(), { hrv_ms: 45 });
    expect(readMetric(s.metrics, "hrv_ms", TODAY)).toMatchObject({ value: 45, age_days: 0, position: "en-dessous" });
    const old = [metric(addDays(TODAY, -3), { hrv_ms: 50 })];
    expect(readMetric(old, "hrv_ms", TODAY)).toMatchObject({ age_days: 3, position: "référence insuffisante" });
    expect(readMetric([], "hrv_ms", TODAY)).toBeNull();
  });
  it("tendance US-31", () => {
    const m = [68, 64, 61, 58, 55].map((v, i) => metric(addDays(TODAY, i - 4), { hrv_ms: v }));
    expect(metricTrend(m, "hrv_ms", addDays(TODAY, -6), TODAY)).toMatchObject({ sufficient: true, direction: "baisse", n: 5 });
    expect(metricTrend(m.slice(3), "hrv_ms", addDays(TODAY, -6), TODAY).sufficient).toBe(false);
  });
  it("totaux : séances prévues exclues, charge inconnue signalée", () => {
    const t = periodTotals([activity(), activity({ tss: null }), hardToday()], TODAY, TODAY);
    expect(t).toMatchObject({ sessions: 2, hours: 2, tss: 50, sessions_without_load: 1 });
  });
  it("dérive cardiaque et tranches", () => {
    const time = Array.from({ length: 361 }, (_, i) => i * 10);
    const r = analyzeStreams({ time, distance: time.map((t) => t * 3), heartrate: time.map((t) => (t > 1800 ? 154 : 140)) }, [100, 130, 150, 160, 170, 180])!;
    expect(r.cardiac_drift_percent).toBeCloseTo(9.1, 0);
    expect(r.segments![0].pace_s_per_km).toBeCloseTo(333, -1);
    expect(Object.values(r.minutes_by_zone!).reduce((a, b) => a + b)).toBeCloseTo(60, -1);
  });
});

describe("verdict du jour", () => {
  it("bonnes mesures : maintenir", () =>
    expect(assessReadiness(withToday())).toMatchObject({ verdict: "maintenir", points: 0 }));
  it("exemple US-23 (TSB -25, récupération 28 %) : remplacer", () => {
    const r = assessReadiness(withTsb(todayMetric(withToday(), { recovery_score: 28 }), -25));
    expect(r.verdict).toBe("remplacer par du facile");
    expect(r.reasons.join()).toMatch(/28 %.*-25/);
  });
  it("accumulation de signaux : repos", () =>
    expect(assessReadiness(withTsb(todayMetric(withToday(), { recovery_score: 20, sleep_duration_minutes: 280 }), -35)).verdict).toBe("repos"));
  it("mesures vieilles de 3 jours : ignorées et signalées", () => {
    const s = athlete({ metrics: [metric(addDays(TODAY, -3), { recovery_score: 10 })] });
    const r = assessReadiness(s);
    expect(r.points).toBe(0);
    expect(r.missing.join()).toContain(addDays(TODAY, -3));
    expect(r.confidence).toBe("faible");
  });
  it("aucune donnée : pas de verdict", () =>
    expect(assessReadiness(athlete({ metrics: [], load: [], activities: [] })).verdict).toBeNull());
});

describe("sécurité médicale", () => {
  it.each([
    "J'ai une douleur dans la poitrine quand je cours depuis hier soir.",
    "Ma poitrine me serre à l'effort", "J'ai fait un malaise pendant ma sortie",
    "je me suis évanoui après la séance", "J'ai des vertiges quand je cours",
    "essoufflement anormal au repos", "j'ai des palpitations",
  ])("alerte : %s", (m) => expect(hasRedFlag(m)).toBe(true));
  it.each([
    "J'ai des courbatures aux cuisses", "Je suis essoufflé en côte, normal ?",
    "Je n'ai pas eu de malaise", "aucune douleur à la poitrine", "J'ai mal au genou",
    "Je bosse les pectoraux, quel exercice ?", "Point sur ma semaine ?",
  ])("pas d'alerte : %s", (m) => expect(hasRedFlag(m)).toBe(false));
  it("reste active jusqu'à l'accord médical", () => {
    const pain = "douleur à la poitrine en courant";
    expect(medicalState([pain, "ok et ma séance ?"])).toBe("active");
    expect(medicalState([pain, "je n'ai pas encore l'accord du médecin"])).toBe("active");
    expect(medicalState([pain, "le médecin m'a donné son accord"])).toBe("cleared");
  });
});

const planWeek = (state = athlete(), over: any = {}) => {
  const start = addDays(state.today, 1);
  return {
    summary: "Plan", start_date: start,
    weeks: [{ focus: "Base", sessions: [
      { date: start, sport: "running", title: "EF", description: "", duration_minutes: 50, intensity: "endurance" },
      { date: addDays(start, 2), sport: "running", title: "Seuil", description: "", duration_minutes: 50, intensity: "threshold", ...over },
      { date: addDays(start, 4), sport: "running", title: "Long", description: "", duration_minutes: 70, intensity: "endurance" },
    ] }],
  };
};
const errorsOf = (raw: any, s = athlete()) => validatePlan(raw, s).errors.join("\n");

describe("plans", () => {
  it("cadre : part du réalisé, +10 % max, 4e semaine allégée", () => {
    const f = buildPlanFrame(athlete(), 4);
    expect(f.weekly_tss_reference).toBe(200);
    expect(f.weeks.map((w) => w.type)).toEqual(["charge", "charge", "charge", "allégée"]);
    expect(f.weeks[0].max_tss).toBe(220);
    expect(f.weeks[3].max_tss).toBeLessThan(f.weeks[0].max_tss);
  });
  it("affûtage avant un objectif A et semaine allégée si TSB < -30", () => {
    const goal = { id: "o", name: "Semi", priority: "A", family: null, type: null, sport: null, date: addDays(TODAY, 12), days_remaining: 12, target_time: null, notes: null, metadata: null };
    expect(buildPlanFrame(athlete({ objectives: [goal] }), 2).weeks.map((w) => w.type)).toEqual(["affûtage", "affûtage"]);
    expect(buildPlanFrame(withTsb(athlete(), -35), 1).weeks[0].type).toBe("allégée");
  });
  it("plan valide : TSS recalculés par le code", () => {
    const { plan, errors } = validatePlan(planWeek(athlete(), { tss: 9999 }), athlete());
    expect(errors).toEqual([]);
    expect(plan!.weeks[0].sessions[1].tss).toBe(63);
  });
  it("refuse les plans incohérents", () => {
    expect(errorsOf(planWeek(athlete(), { duration_minutes: 200 }))).toMatch(/TSS au total/);
    expect(errorsOf(planWeek(athlete(), { date: addDays(TODAY, -1) }))).toMatch(/passée/);
    expect(errorsOf(planWeek(athlete(), { date: addDays(TODAY, 30) }))).toMatch(/hors de la semaine/);
    expect(errorsOf(planWeek(athlete(), { sport: "swimming" }))).toMatch(/sport inconnu/);
    expect(errorsOf(planWeek(athlete(), { equipment: ["treadmill"] }))).toMatch(/non confirmé/);
    expect(errorsOf({ weeks: [] })).toMatch(/aucune semaine/);
    const twice = planWeek(); twice.weeks[0].sessions[0].intensity = "vo2max"; twice.weeks[0].sessions[0].date = twice.weeks[0].sessions[1].date;
    expect(errorsOf(twice)).toMatch(/deux séances intenses/);
  });
  it("respecte disponibilités et matériel mémorisé", () => {
    // Séance de seuil : samedi 20 juin.
    const s = athlete({ availability: { saturday: { available: false, minutes: null, slots: null } } });
    expect(errorsOf(planWeek(s), s)).toMatch(/jour indisponible/);
    const memory = (content: string) => athlete({ memories: [{ id: "m", category: "equipment", content, review_at: null }] });
    expect(errorsOf(planWeek(athlete(), { equipment: ["treadmill"] }), memory("A un tapis de course"))).toBe("");
    expect(errorsOf(planWeek(athlete(), { equipment: ["treadmill"] }), memory("home trainer, pas de tapis"))).toMatch(/non confirmé/);
  });
  it("disponibilités jamais remplies = inconnues", () => {
    expect(parseAvailability({ monday: { enabled: false, slots: [] } })).toEqual({});
    expect(parseAvailability({ monday: { enabled: true, slots: [{ start: "07:00", end: "08:30" }] }, tuesday: { enabled: false } }))
      .toMatchObject({ monday: { available: true, minutes: 90 }, tuesday: { available: false } });
  });
});

describe("adaptations", () => {
  it("avant / après, et refus d'une séance passée ou inconnue", () => {
    const s = withToday();
    const target = s.activities[s.activities.length - 1];
    const ok = validateAdaptation({ summary: "", changes: [{ activity_id: target.id, action: "update", reason: "", intensity: "endurance", duration_minutes: 45, title: "EF" }] }, s);
    expect(ok.adaptation!.changes[0]).toMatchObject({ before: { duration_minutes: 60 }, after: { duration_minutes: 45, tss: 38 } });
    const past = activity({ status: "planned", date: addDays(TODAY, -1) });
    expect(validateAdaptation({ changes: [{ activity_id: past.id, action: "cancel" }] }, { ...s, activities: [past] }).errors[0]).toMatch(/passée/);
    expect(validateAdaptation({ changes: [{ activity_id: "x", action: "cancel" }] }, s).errors[0]).toMatch(/introuvable/);
  });
  it("« ok » seul vaut accord, pas une question", () => {
    for (const m of ["Ok", "oui, vas-y !", "Je valide", "c'est bon merci"]) expect(isApproval(m)).toBe(true);
    for (const m of ["ok mais plutôt jeudi", "non", "c'est bon pour ma forme ?", "oui et demain ?"]) expect(isApproval(m)).toBe(false);
  });
  it("n'écrase pas une séance modifiée entre-temps", async () => {
    const s = withToday();
    const t = s.activities[s.activities.length - 1];
    const { adaptation } = validateAdaptation({ changes: [{ activity_id: t.id, action: "cancel" }] }, s);
    const db = fakeSupabase({
      chat_messages: [{ id: "m1", attachment: { type: "adaptation", status: "pending", adaptation } }],
      sports: [{ id: "s1", name: "running" }],
      activities: [{ id: t.id, title: "Changée", scheduled_date: TODAY, planned_duration_minutes: 60 }],
    });
    db.client.rpc = vi.fn(async () => ({ data: 1, error: null }));
    await expect(acceptProposal(db.client, "m1", TODAY)).rejects.toThrow(/a changé/);
    expect(db.client.rpc).not.toHaveBeenCalled();
    db.tables.activities[0].title = t.title;
    expect(await acceptProposal(db.client, "m1", TODAY)).toEqual({ type: "adaptation", count: 1 });
  });
});

describe("ouverture", () => {
  it("alertes seulement si les données du jour les justifient", () => {
    expect(buildAlerts(withToday())).toEqual([]);
    expect(buildAlerts(todayMetric(withToday(), { recovery_score: 22 }))[0].message).toContain("22 %");
    expect(buildAlerts(withToday(athlete({ metrics: [metric(addDays(TODAY, -2), { recovery_score: 10 })] })))).toEqual([]);
  });
  it("bienvenue : prénom, sport, objectif", () => {
    const goal = { id: "o", name: "Semi de Lyon", priority: "A", family: null, type: null, sport: null, date: addDays(TODAY, 18), days_remaining: 18, target_time: null, notes: null, metadata: null };
    expect(buildWelcome(athlete({ objectives: [goal] }))).toMatch(/Alex[\s\S]*course à pied[\s\S]*Semi de Lyon\*\* dans 18 jours/);
  });
  it("dossier sans NaN ni undefined, même vide", () => {
    const text = JSON.stringify(buildDossier(athlete({ metrics: [], activities: [], load: [], sports: [] })));
    expect(text).not.toMatch(/NaN|undefined|Infinity/);
    expect(JSON.parse(text)).toMatchObject({ charge: null, recuperation: { score: null } });
  });
});

/** Faux modèle : rejoue des tours prévus et garde les requêtes reçues. */
function fakeLLM(rounds: { text?: string; calls?: [string, unknown][]; finish?: string }[]) {
  const requests: any[] = [];
  const create = async (params: any) => {
    requests.push(JSON.parse(JSON.stringify(params)));
    const r = rounds[Math.min(requests.length - 1, rounds.length - 1)];
    return (async function* () {
      for (const c of r.text ?? "") yield { choices: [{ delta: { content: c } }] };
      if (params.tool_choice !== "none")
        for (let i = 0; i < (r.calls ?? []).length; i++) {
          const [name, args] = r.calls![i];
          const json = typeof args === "string" ? args : JSON.stringify(args);
          yield { choices: [{ delta: { tool_calls: [{ index: i, id: `c${requests.length}${i}`, function: { name, arguments: json.slice(0, 5) }, extra_content: { google: { thought_signature: "sig" } } }] } }] };
          yield { choices: [{ delta: { tool_calls: [{ index: i, function: { arguments: json.slice(5) } }] } }] };
        }
      yield { choices: [{ delta: {}, finish_reason: r.finish ?? "stop" }] };
    })();
  };
  return { requests, llm: { provider: "gemini", model: "test", client: { chat: { completions: { create } } } } as any };
}
const talk = async (rounds: Parameters<typeof fakeLLM>[0], state = athlete(), tables: any = {}) => {
  const db = fakeSupabase(tables);
  const toolkit = createToolkit({ supabase: db.client, userId: USER, state });
  const { llm, requests } = fakeLLM(rounds);
  const result = await runCoach({ llm, toolkit, messages: [{ role: "user", content: "?" }], onText: () => {} });
  const outputs = requests[requests.length - 1].messages.filter((m: any) => m.role === "tool").map((m: any) => JSON.parse(m.content));
  return { result, toolkit, requests, outputs, db };
};

describe("boucle d'outils", () => {
  it("exécute plusieurs outils et renvoie la signature de réflexion", async () => {
    const { result, requests, outputs, toolkit } = await talk([
      { calls: [["compute_targets", { sport: "running", intensity: "threshold" }], ["get_recovery_trend", { days: 14 }]] },
      { text: "Réponse" },
    ]);
    expect(result.text).toBe("Réponse");
    expect(outputs[0].pace).toBe("4'25-4'16/km");
    expect(outputs[1].vfc_ms.sufficient).toBe(true);
    expect(requests[1].messages[1].tool_calls[0].extra_content.google.thought_signature).toBe("sig");
    expect(toolkit.sources.length).toBe(2);
  });
  it("s'arrête après la limite de tours", async () => {
    const { requests, result } = await talk([{ calls: [["get_weather", {}]] }]);
    expect(requests).toHaveLength(MAX_TOOL_ROUNDS + 1);
    expect(requests[MAX_TOOL_ROUNDS].tool_choice).toBe("none");
    expect(result.text).not.toBe("");
  });
  it("erreurs d'outil renvoyées au modèle, sans planter", async () => {
    const { outputs } = await talk([
      { calls: [["get_activities", "{tronqué"], ["constructor", {}], ["get_activities", { from: "hier", to: TODAY }]] },
      { text: "ok" },
    ]);
    expect(outputs.every((o: any) => o.erreur)).toBe(true);
  });
  it("ne lit jamais les données d'un autre compte", async () => {
    const old = addDays(TODAY, -200);
    const row = (id: string, user_id: string) => ({ id, user_id, title: id, scheduled_date: old, status: "completed", actual_duration_minutes: 30, tss: 20 });
    const { outputs } = await talk(
      [{ calls: [
        ["get_activities", { from: old, to: old, user_id: "user-2" }],
        ["get_activity_detail", { activity_id: "autre", user_id: "user-2" }],
      ] }, { text: "ok" }],
      athlete(), { activities: [row("mienne", USER), row("autre", "user-2")] });
    expect(outputs[0].seances.map((s: any) => s.id)).toEqual(["mienne"]);
    expect(outputs[1].erreur).toMatch(/introuvable/);
  });
  it("plan refusé puis corrigé ; rien n'est écrit au calendrier", async () => {
    const { toolkit, outputs, db } = await talk([
      { calls: [["propose_plan", planWeek(athlete(), { duration_minutes: 300 })]] },
      { calls: [["propose_plan", planWeek()]] },
      { text: "Voilà" },
    ]);
    expect(outputs.map((o: any) => o.accepte)).toEqual([false, true]);
    expect(toolkit.proposal?.type).toBe("plan");
    expect(db.log).toEqual([]);
  });
  it("échec définitif annoncé même si le modèle prétend le contraire", async () => {
    const { result, toolkit } = await talk([{ calls: [["propose_plan", { weeks: [] }]] }, { text: "Ton plan est prêt !" }]);
    expect(toolkit.proposal).toBeNull();
    expect(result.text).toMatch(/Rien n'a été ajouté/);
  });
  it("mémorise pour l'utilisateur de la session, sans doublon", async () => {
    const fact = { category: "injury", content: "Gêne au genou droit", user_id: "user-2" };
    const { db } = await talk([{ calls: [["remember_fact", fact], ["remember_fact", fact]] }, { text: "ok" }]);
    expect(db.tables.coach_memories).toHaveLength(1);
    expect(db.tables.coach_memories[0]).toMatchObject({ user_id: USER, review_at: addDays(TODAY, 14) });
  });
  it("signale une réponse tronquée", async () =>
    expect((await talk([{ text: "Début", finish: "length" }])).result.text).toMatch(/interrompue/));
  it("deux appels au même index restent distincts", () => {
    const calls: any[] = [];
    mergeToolCall(calls, { index: 0, id: "a", function: { name: "x", arguments: "{}" } });
    mergeToolCall(calls, { index: 0, id: "b", function: { name: "y", arguments: "{}" } });
    expect(calls.map((c) => c.function.name)).toEqual(["x", "y"]);
  });
});

describe("chargement de l'état", () => {
  it("volume global non additionné, données absentes à null", async () => {
    const sport = (id: string) => ({ user_id: USER, sport_id: id, target_hours_per_week: 8, sports: { name: id, name_fr: id } });
    const { client } = fakeSupabase({
      users: [{ id: USER, full_name: "Alex Test" }],
      user_sports: [sport("running"), sport("cycling"), sport("strength")],
      objectives: [{ id: "o", user_id: USER, status: "active", name: "Force", priority: "B", event_date: null }],
    });
    const s = await loadAthleteState(client, USER, "Europe/Paris");
    expect(s).toMatchObject({ first_name: "Alex", weather: null, load: [], unavailable: [] });
    expect(s.profile).toMatchObject({ weekly_hours: 8, lthr: null });
    expect(s.objectives[0]).toMatchObject({ name: "Force", days_remaining: null });
  });
});
