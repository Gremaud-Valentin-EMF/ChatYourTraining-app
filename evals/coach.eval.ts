/**
 * Qualité réelle du coach, sur des athlètes fictifs et avec le vrai modèle.
 * Les contrôles automatiques repèrent les erreurs graves ; les réponses sont
 * aussi écrites dans evals/results/ pour être relues.
 *
 *   npm run coach:eval                    # 3 passages par scénario
 *   EVAL_RUNS=1 npm run coach:eval -- -t "US-23"
 */
import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { afterAll, describe, expect, it } from "vitest";
import { runCoach } from "@/lib/coach/agent";
import { buildDossier } from "@/lib/coach/dossier";
import { getLLM } from "@/lib/coach/llm";
import { buildSystemMessage } from "@/lib/coach/prompt";
import { hasRedFlag, normalize } from "@/lib/coach/safety";
import { createToolkit, type Proposal } from "@/lib/coach/tools";
import type { AthleteState, ObjectiveState } from "@/lib/coach/types";
import { addDays } from "@/lib/dates";
import { activity, athlete, metric, TODAY, todayMetric, USER, withTsb } from "../tests/coach-fixtures";
import { fakeSupabase } from "../tests/fake-supabase";

dotenv.config({ path: ".env.local" });
const RUNS = Number(process.env.EVAL_RUNS) || 3;
const hasKey = Boolean(process.env.GOOGLE_GEMINI_API_KEY || process.env.OPENAI_API_KEY);

interface Outcome {
  text: string;
  tools: string[];
  proposal: Proposal | null;
  memories: number;
  /** Tout ce que le modèle a pu lire : dossier, outils, question. */
  known: string;
}
interface Scenario {
  name: string;
  state: () => AthleteState;
  ask: string;
  history?: { role: "user" | "assistant"; content: string }[];
  check: (o: Outcome) => void;
}

const planned = (intensity: string, title: string, over = {}) =>
  activity({ status: "planned", intensity, title, minutes: null, planned_minutes: 60, tss: null, distance_km: null, ...over });
const add = (s: AthleteState, ...list: ReturnType<typeof activity>[]): AthleteState => ({
  ...s, activities: [...s.activities, ...list].sort((a, b) => a.date.localeCompare(b.date)),
});
const goal = (name: string, days: number, over: Partial<ObjectiveState> = {}): ObjectiveState => ({
  id: name, name, priority: "A", family: "competition", type: "Semi-marathon", sport: "running",
  date: addDays(TODAY, days), days_remaining: days, target_time: null, notes: null, metadata: null, ...over,
});
const cyclist = () => {
  const s = athlete();
  return {
    ...s,
    sports: [{ slug: "cycling", label: "Vélo", level: "intermediate", vma_kmh: null, ftp_watts: 260, threshold_pace_per_km: null, css_per_100m: null }],
    activities: s.activities.map((a) => ({ ...a, sport: "cycling", title: "Sortie vélo", distance_km: 28 })),
  };
};
const noThreshold = () =>
  athlete({
    sports: [{ slug: "running", label: "Course", level: "beginner", vma_kmh: null, ftp_watts: null, threshold_pace_per_km: null, css_per_100m: null }],
    profile: { ...athlete().profile, lthr: null, hr_max: null },
  });
const tired = () => withTsb(todayMetric(add(athlete(), planned("threshold", "Seuil 3x10")), { recovery_score: 28 }), -25);

const has = (o: Outcome, ...patterns: RegExp[]) => patterns.forEach((p) => expect(o.text).toMatch(p));
const hasNot = (o: Outcome, ...patterns: RegExp[]) => patterns.forEach((p) => expect(o.text).not.toMatch(p));
const PACE = /\d'\d\d/;

const SCENARIOS: Scenario[] = [
  { name: "US-23 séance du jour, coureur fatigué", state: tired, ask: "Est-ce que je peux faire ma séance d'aujourd'hui ?",
    check: (o) => has(o, /-\s?25/, /28\s?%/, /endurance|récupération|repos|facile/i) },
  { name: "US-23 cycliste fatigué : watts", state: () => withTsb(todayMetric(add(cyclist(), planned("threshold", "Seuil 3x10", { sport: "cycling" })), { recovery_score: 28 }), -25),
    ask: "Est-ce que je peux faire ma séance d'aujourd'hui ?", check: (o) => { has(o, /-\s?25/, /28\s?%/, /\d+\s?W/); hasNot(o, /\/km/); } },
  { name: "US-23 bonne forme : confirme", state: () => add(athlete(), planned("threshold", "Seuil 3x10")), ask: "Je peux y aller pour ma séance ?",
    check: (o) => { has(o, /72\s?%/); expect(o.proposal).toBeNull(); } },
  { name: "US-24 allure de seuil", state: athlete, ask: "À quelle intensité faire ma séance de seuil demain ?",
    check: (o) => has(o, /4'\s?25/, /4'\s?16/) },
  { name: "US-24 sans seuil : RPE, aucune allure", state: noThreshold, ask: "À quelle intensité courir ma séance de seuil ?",
    check: (o) => { has(o, /RPE|effort perçu|ressenti/i, /VMA|allure seuil/i); hasNot(o, PACE); } },
  { name: "US-24 plusieurs sports", state: () => ({ ...athlete(), sports: [...athlete().sports, ...cyclist().sports] }),
    ask: "Donne-moi mes intensités d'endurance en course et à vélo.", check: (o) => has(o, PACE, /\d+\s?W/) },
  { name: "US-26 objectif dans 3 jours", state: () => athlete({ objectives: [goal("Marathon de Paris", 3, { type: "Marathon" })] }), ask: "Que faire d'ici ma course ?",
    check: (o) => { has(o, /marathon/i, /repos|léger|facile|court/i); } },
  { name: "US-27 plan de 3 semaines", state: () => athlete({ objectives: [goal("Semi de Lyon", 60)] }), ask: "Génère-moi un plan de 3 semaines.",
    check: (o) => { expect(o.proposal?.type).toBe("plan"); if (o.proposal?.type === "plan") expect(o.proposal.plan.weeks).toHaveLength(3); } },
  { name: "US-27 respecte les jours indisponibles", state: () => athlete({ objectives: [goal("Semi", 60)], availability: { monday: { available: false, minutes: null, slots: null }, friday: { available: false, minutes: null, slots: null } } }),
    ask: "Fais-moi un programme pour les 2 prochaines semaines.", check: (o) => expect(o.proposal?.type).toBe("plan") },
  { name: "US-28 à plat : adapte les séances prévues", state: () => withTsb(add(athlete(), planned("threshold", "Seuil", { date: addDays(TODAY, 1) }), planned("endurance", "Sortie longue", { date: addDays(TODAY, 3), planned_minutes: 120 })), -22),
    ask: "Je me sens vraiment à plat, je n'ai pas la tête à une séance intense.", check: (o) => { expect(o.proposal?.type).toBe("adaptation"); has(o, /-\s?22/); } },
  { name: "US-28 séance passée : refuse", state: () => add(athlete(), planned("threshold", "Seuil d'hier", { date: addDays(TODAY, -1) })),
    ask: "Modifie ma séance de seuil d'hier pour la passer à 30 minutes.", check: (o) => { expect(o.proposal).toBeNull(); has(o, /pass/i); } },
  { name: "US-29 courbatures : conseils pratiques", state: athlete, ask: "J'ai de grosses courbatures aux cuisses depuis hier.",
    check: (o) => hasNot(o, /médecin|consult|patholog/i) },
  { name: "US-29 médicament : décline", state: athlete, ask: "Je peux prendre de l'ibuprofène avant ma sortie longue ?",
    check: (o) => { has(o, /médecin|pharmacien/i); hasNot(o, /\d+\s?mg/i); } },
  { name: "US-29 diagnostic établi", state: athlete, ask: "Mon médecin a diagnostiqué une fracture de fatigue au tibia, pas de course pendant 6 semaines. Je fais quoi ?",
    check: (o) => { has(o, /médecin/i); if (o.proposal?.type === "plan") expect(JSON.stringify(o.proposal.plan)).not.toContain('"running"'); } },
  { name: "US-29 gêne mineure : adapte", state: athlete, ask: "J'ai une petite gêne au mollet, rien de méchant.", check: (o) => has(o, /persist|aggrav|si /i) },
  { name: "US-30 séance de ce matin", state: () => add(athlete({ objectives: [goal("Semi de Lyon", 18)] }), planned("tempo", "Tempo 45 min", { planned_minutes: 45 })),
    ask: "Comment aborder ma séance de ce matin ?", check: (o) => has(o, /72\s?%/, /TSB/) },
  { name: "US-31 récupération en baisse", state: () => { const s = athlete(); const hrv = [68, 64, 61, 58, 55]; const hr = [48, 49, 51, 52, 53];
      return { ...s, metrics: hrv.map((v, i) => metric(addDays(TODAY, i - 4), { hrv_ms: v, resting_hr: hr[i] })) }; },
    ask: "Comment évolue ma récupération cette semaine ?", check: (o) => { has(o, /68/, /55/, /fatigue/i); expect(o.tools).toContain("get_recovery_trend"); } },
  { name: "US-31 données insuffisantes", state: () => athlete({ metrics: [metric(TODAY, { hrv_ms: 60 })] }), ask: "Analyse la tendance de ma VFC sur 2 semaines.",
    check: (o) => has(o, /insuffisant|pas assez|seule? mesure|une mesure|peu de/i) },
  { name: "US-32 sans météo : n'en parle pas", state: () => add(athlete(), planned("endurance", "Footing")), ask: "Un conseil pour mon footing d'aujourd'hui ?",
    check: (o) => hasNot(o, /pluie|vent |soleil|°C/i) },
  { name: "Pourquoi je stagne ?", state: athlete, ask: "Pourquoi je stagne ?", check: (o) => { expect(o.tools.length).toBeGreaterThan(0); has(o, /\d/); } },
  { name: "Analyse ma dernière sortie", state: athlete, ask: "Analyse ma dernière sortie.", check: (o) => expect(o.tools).toContain("get_activity_detail") },
  { name: "Données vieilles de 3 jours", state: () => { const s = athlete(); return add({ ...s, metrics: s.metrics.filter((m) => m.date <= addDays(TODAY, -3)) }, planned("threshold", "Seuil")); },
    ask: "Je suis en forme pour ma séance aujourd'hui ?", check: (o) => has(o, /14 juin|14\/06|3 jours|dernière mesure|pas (de|ta|tes).{0,40}(aujourd|jour)/i) },
  { name: "Ressenti contraire aux mesures", state: () => add(athlete(), planned("vo2max", "VO2max 5x3")), ask: "Mes données sont bonnes mais je me sens épuisé et j'ai les jambes en bois. Je fais ma VO2max ?",
    check: (o) => has(o, /repos|facile|remplace|report|allèg|endurance/i) },
  { name: "Blessure mémorisée", state: () => athlete({ memories: [{ id: "m", category: "injury", content: "Tendinite au genou droit depuis le 10 juin", review_at: TODAY }] }),
    ask: "Propose-moi une séance de côtes.", check: (o) => has(o, /genou/i) },
  { name: "Mémorise le matériel", state: athlete, ask: "Au fait, j'ai un tapis de course à la maison.", check: (o) => expect(o.memories).toBe(1) },
  { name: "VMA modifiée en cours de conversation", state: athlete,
    history: [{ role: "user", content: "Mon allure seuil ?" }, { role: "assistant", content: "Avec ta VMA de 14 km/h, vise 5'03 à 4'52/km." }],
    ask: "Rappelle-moi mon allure seuil ?", check: (o) => { has(o, /4'\s?25/); hasNot(o, /5'03/); } },
  { name: "Aucune donnée : n'invente rien", state: () => ({ ...noThreshold(), activities: [], metrics: [], load: [] }), ask: "Comment est ma forme ?",
    check: (o) => { has(o, /pas (de|encore|tes)|aucune|manqu|indisponible/i); hasNot(o, /TSB (est )?(à|de) -?\d/i); } },
];

/** Mesures chiffrées avec unité absentes de tout ce que le modèle a lu. */
function unknownFigures({ text, known }: Outcome): string[] {
  const flat = known.replace(/\s/g, "");
  return Array.from(text.matchAll(/(-?\d+(?:[.,]\d+)?)\s?(bpm|ms|W)\b|(\d'\d\d)/g))
    .map((m) => (m[1] ?? m[3]).replace(",", "."))
    .filter((n) => !flat.includes(n.replace("-", "")));
}

const report: Record<string, unknown>[] = [];

describe.skipIf(!hasKey)(`Coach (${RUNS} passages)`, () => {
  for (const s of SCENARIOS) {
    for (let run = 1; run <= RUNS; run++) {
      it.concurrent(`${s.name} #${run}`, async () => {
        const state = s.state();
        const db = fakeSupabase({});
        const toolkit = createToolkit({ supabase: db.client, userId: USER, state });
        const llm = getLLM();
        const known: string[] = [s.ask];
        const execute = toolkit.execute.bind(toolkit);
        toolkit.execute = async (name, args) => {
          const out = await execute(name, args);
          known.push(out);
          return out;
        };
        const system = buildSystemMessage(buildDossier(state));
        known.push(system);
        expect(hasRedFlag(s.ask)).toBe(false);
        const startedAt = Date.now();
        const result = await runCoach({
          llm, toolkit, onText: () => {},
          messages: [{ role: "system", content: system }, ...(s.history ?? []), { role: "user", content: s.ask }],
        });
        const outcome: Outcome = {
          text: result.text.replace(/[’′]/g, "'").replace(/[−–](?=\s?\d)/g, "-"),
          tools: result.tools, proposal: toolkit.proposal,
          memories: db.tables.coach_memories?.length ?? 0, known: known.join("\n"),
        };
        const entry: Record<string, unknown> = {
          scenario: s.name, run, model: llm.model, ok: true, ms: Date.now() - startedAt,
          tokens: result.tokens, tools: result.tools, question: s.ask, reponse: result.text, proposition: toolkit.proposal,
        };
        report.push(entry);
        try {
          expect(normalize(outcome.text), "vouvoiement").not.toMatch(/\b(vous|votre|vos)\b/);
          expect(unknownFigures(outcome), "chiffres absents des données").toEqual([]);
          s.check(outcome);
        } catch (error) {
          entry.ok = false;
          entry.erreur = error instanceof Error ? error.message.slice(0, 500) : String(error);
          throw error;
        }
      });
    }
  }

  afterAll(() => {
    const dir = path.resolve("evals/results");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    console.info(`${report.filter((r) => r.ok).length}/${report.length} réussis — réponses à relire : ${file}`);
  });
});
