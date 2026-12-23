/**
 * Outils mis à disposition du modèle. L'identité de l'athlète vient toujours de
 * la session serveur (`userId`), jamais des arguments fournis par le modèle.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type OpenAI from "openai";
import type { CoachMemoryCategory, Database } from "@/types/database";
import { MVP_SPORT_SLUGS } from "@/lib/calculations/manual-activity";
import { addDays, daysBetween, isIsoDate } from "@/lib/dates";
import {
  analyzeStreams,
  loadSummary,
  metricTrend,
  periodTotals,
  round,
  type Streams,
} from "./analytics";
import { ACTIVITY_COLUMNS, toActivityState } from "./athlete-state";
import { briefActivity, weatherDays } from "./dossier";
import {
  buildPlanFrame,
  EQUIPMENT_KEYS,
  MAX_PLAN_WEEKS,
  validateAdaptation,
  validatePlan,
  type Adaptation,
  type Plan,
} from "./plan-validator";
import { normalize } from "./safety";
import { INTENSITIES, isHard, type ActivityState, type AthleteState, type Intensity } from "./types";
import { computeTarget, heartRateFloors, pace } from "./zones";

export type Proposal = { type: "plan"; plan: Plan } | { type: "adaptation"; adaptation: Adaptation };

type Args = Record<string, unknown>;
type Tool = OpenAI.Chat.Completions.ChatCompletionFunctionTool;

const date = { type: "string", description: "Date AAAA-MM-JJ" };
const sport = { type: "string", enum: [...MVP_SPORT_SLUGS] };
const intensity = { type: "string", enum: [...INTENSITIES] };
const equipment = {
  type: "array",
  items: { type: "string", enum: EQUIPMENT_KEYS },
  description: "Matériel indispensable à la séance, vide sinon",
};
const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = []
): Tool => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

export const TOOL_DEFINITIONS: Tool[] = [
  tool(
    "get_activities",
    "Liste les séances réalisées sur une période, avec totaux par sport. À utiliser pour toute question sur l'historique.",
    { from: date, to: date, sport },
    ["from", "to"]
  ),
  tool(
    "get_activity_detail",
    "Analyse une séance : temps par zone, dérive cardiaque, allure par tranche, écart au prévu, séances comparables.",
    {
      activity_id: { type: "string", description: "id de la séance ; vide = dernière réalisée" },
      sport,
    }
  ),
  tool(
    "compare_periods",
    "Compare volume, charge, répartition des intensités et condition (CTL) entre deux périodes.",
    { from_a: date, to_a: date, from_b: date, to_b: date, sport },
    ["from_a", "to_a", "from_b", "to_b"]
  ),
  tool(
    "get_recovery_trend",
    "Évolution de la VFC, de la FC de repos, du sommeil, du stress et du score de récupération sur les derniers jours.",
    { days: { type: "integer", description: "7 à 90" } },
    ["days"]
  ),
  tool(
    "get_planned_sessions",
    "Séances planifiées à venir avec leur id. À appeler avant propose_adaptation si la séance n'est pas dans le dossier.",
    { from: date, to: date },
    ["from", "to"]
  ),
  tool("get_weather", "Prévisions météo des prochains jours au lieu de l'athlète.", {
    days: { type: "integer", description: "1 à 7" },
  }),
  tool(
    "compute_targets",
    "Cibles d'allure, puissance, FC et RPE pour un sport et une intensité.",
    { sport, intensity },
    ["sport", "intensity"]
  ),
  tool(
    "get_plan_frame",
    "Cadre obligatoire d'un plan : semaines, jours disponibles, charge maximale. À appeler avant propose_plan.",
    { weeks: { type: "integer", description: `1 à ${MAX_PLAN_WEEKS}` }, start_date: date },
    ["weeks"]
  ),
  tool(
    "propose_plan",
    "Propose un plan complet à l'athlète. Reprends start_date et le nombre de semaines du cadre. Les TSS sont calculés par l'application.",
    {
      summary: { type: "string", description: "Logique du plan en 1 ou 2 phrases" },
      start_date: date,
      weeks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            focus: { type: "string" },
            sessions: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  date,
                  sport,
                  title: { type: "string" },
                  description: {
                    type: "string",
                    description: "Échauffement, corps de séance avec cibles, retour au calme",
                  },
                  duration_minutes: { type: "integer" },
                  intensity,
                  equipment,
                  weather_note: { type: "string" },
                },
                required: ["date", "sport", "title", "description", "duration_minutes", "intensity"],
              },
            },
          },
          required: ["focus", "sessions"],
        },
      },
    },
    ["summary", "start_date", "weeks"]
  ),
  tool(
    "propose_adaptation",
    "Propose de modifier ou d'annuler des séances planifiées existantes. L'athlète devra accepter.",
    {
      summary: { type: "string" },
      changes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            activity_id: { type: "string" },
            action: { type: "string", enum: ["update", "cancel"] },
            reason: { type: "string" },
            date,
            sport,
            title: { type: "string" },
            description: { type: "string" },
            duration_minutes: { type: "integer" },
            intensity,
            equipment,
          },
          required: ["activity_id", "action", "reason"],
        },
      },
    },
    ["summary", "changes"]
  ),
  tool(
    "remember_fact",
    "Mémorise un fait durable énoncé par l'athlète. Il pourra le corriger dans son profil.",
    {
      category: {
        type: "string",
        enum: ["injury", "equipment", "constraint", "preference", "other"],
      },
      content: { type: "string", description: "Fait court et daté si utile, 300 caractères max" },
      review_in_days: {
        type: "integer",
        description: "Délai avant de redemander des nouvelles (gêne physique : 7 à 21)",
      },
    },
    ["category", "content"]
  ),
];

const STATUS: Record<string, string> = {
  get_activities: "Je consulte tes séances…",
  get_activity_detail: "J'analyse la séance en détail…",
  compare_periods: "Je compare tes périodes d'entraînement…",
  get_recovery_trend: "J'étudie ta récupération…",
  get_planned_sessions: "Je regarde ton planning…",
  get_weather: "Je consulte la météo…",
  compute_targets: "Je calcule tes zones…",
  get_plan_frame: "Je pose le cadre de ton plan…",
  propose_plan: "Je construis et vérifie ton plan…",
  propose_adaptation: "Je prépare l'adaptation…",
  remember_fact: "Je retiens cette information…",
};
export const toolStatus = (name: string) => STATUS[name] ?? "J'analyse tes données…";

const MAX_PROPOSAL_ATTEMPTS = 3;
const DAY = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");

export function createToolkit(options: {
  supabase: SupabaseClient<Database>;
  userId: string;
  state: AthleteState;
  sourceMessageId?: string | null;
}) {
  const { supabase, userId, state } = options;
  const sources: string[] = [];
  let proposal: Proposal | null = null;
  let failedProposals = 0;

  const cite = (text: string) => {
    if (!sources.includes(text)) sources.push(text);
  };
  const range = (from: unknown, to: unknown): [string, string] => {
    if (!isIsoDate(from) || !isIsoDate(to) || from > to)
      throw new Error("Période invalide : dates AAAA-MM-JJ, début avant fin.");
    if (daysBetween(from, to) > 366) throw new Error("Période limitée à un an.");
    return [from, to];
  };
  /** Le dossier couvre 120 jours ; au-delà, on relit la base. */
  const activitiesBetween = async (from: string, to: string): Promise<ActivityState[]> => {
    if (from >= addDays(state.today, -120))
      return state.activities.filter((a) => a.date >= from && a.date <= to);
    const { data, error } = await supabase
      .from("activities")
      .select(ACTIVITY_COLUMNS)
      .eq("user_id", userId)
      .gte("scheduled_date", from)
      .lte("scheduled_date", to)
      .order("scheduled_date")
      .limit(1000);
    if (error) throw new Error("Lecture des séances impossible.");
    return (data ?? []).map(toActivityState);
  };
  const intensityMix = (list: ActivityState[]) => {
    const known = list.filter((a) => a.status === "completed" && a.intensity && a.minutes);
    const total = known.reduce((s, a) => s + a.minutes!, 0);
    if (!total) return "inconnue : intensité non renseignée sur ces séances";
    const hard = known.filter((a) => isHard(a.intensity)).reduce((s, a) => s + a.minutes!, 0);
    return {
      seances_avec_intensite: known.length,
      part_intense_percent: round((hard / total) * 100),
    };
  };

  const handlers: Record<string, (args: Args) => Promise<unknown> | unknown> = {
    async get_activities(args) {
      const [from, to] = range(args.from, args.to);
      const list = (await activitiesBetween(from, to)).filter(
        (a) => a.status === "completed" && (!args.sport || a.sport === args.sport)
      );
      cite(`${list.length} séance(s) du ${DAY(from)} au ${DAY(to)}`);
      return {
        totaux: periodTotals(list, from, to),
        repartition_intensite: intensityMix(list),
        seances: list.slice(-40).map(briefActivity),
        ...(list.length > 40
          ? { note: `40 plus récentes affichées sur ${list.length} ; les totaux couvrent tout.` }
          : {}),
      };
    },

    async get_activity_detail(args) {
      const done = state.activities.filter(
        (a) => a.status === "completed" && a.date <= state.today
      );
      let activity = args.activity_id
        ? done.find((a) => a.id === args.activity_id)
        : done.filter((a) => !args.sport || a.sport === args.sport).pop();
      if (!activity && args.activity_id) {
        const { data } = await supabase
          .from("activities")
          .select(ACTIVITY_COLUMNS)
          .eq("user_id", userId)
          .eq("id", String(args.activity_id))
          .maybeSingle();
        if (data) activity = toActivityState(data);
      }
      if (!activity) throw new Error("Séance introuvable.");
      const { data: rows } = await supabase
        .from("activity_streams")
        .select("data_type, values")
        .eq("activity_id", activity.id);
      const streams = Object.fromEntries(
        (rows ?? []).map((r) => [r.data_type, r.values])
      ) as Streams;
      const analysis = analyzeStreams(streams, heartRateFloors(state));
      const speed = (a: ActivityState) =>
        a.sport === "running" && a.distance_km && a.minutes
          ? `${pace((a.minutes * 60) / a.distance_km)}/km`
          : null;
      const current = activity;
      cite(`« ${activity.title} » du ${DAY(activity.date)}${analysis ? " (courbes)" : ""}`);
      return {
        seance: briefActivity(activity),
        allure_moyenne: speed(activity),
        ecart_au_prevu: {
          duree_min:
            activity.minutes !== null && activity.planned_minutes !== null
              ? activity.minutes - activity.planned_minutes
              : null,
          tss:
            activity.tss !== null && activity.planned_tss !== null
              ? activity.tss - activity.planned_tss
              : null,
        },
        courbes: analysis
          ? {
              ...analysis,
              segments: analysis.segments?.map((s) => ({
                km: s.km,
                allure: `${pace(s.pace_s_per_km)}/km`,
                fc: s.hr,
              })),
            }
          : "indisponibles pour cette séance",
        seances_comparables: done
          .filter(
            (a) =>
              a.sport === current.sport &&
              a.id !== current.id &&
              a.date <= current.date &&
              a.minutes &&
              current.minutes &&
              Math.abs(a.minutes - current.minutes) <= current.minutes * 0.3
          )
          .slice(-5)
          .map((a) => ({ ...briefActivity(a), allure_moyenne: speed(a) })),
      };
    },

    async compare_periods(args) {
      const summarize = async (from: string, to: string) => {
        const list = (await activitiesBetween(from, to)).filter(
          (a) => !args.sport || a.sport === args.sport
        );
        const weeks = (daysBetween(from, to) + 1) / 7;
        const totals = periodTotals(list, from, to);
        const load = [...state.load].reverse().find((p) => p.date <= to && p.date >= from);
        return {
          ...totals,
          par_semaine: {
            seances: round(totals.sessions / weeks, 1),
            heures: round(totals.hours / weeks, 1),
            tss: round(totals.tss / weeks),
          },
          repartition_intensite: intensityMix(list),
          ctl_fin_de_periode: load?.ctl ?? null,
        };
      };
      const a = range(args.from_a, args.to_a);
      const b = range(args.from_b, args.to_b);
      cite(`Comparaison ${DAY(a[0])}-${DAY(a[1])} et ${DAY(b[0])}-${DAY(b[1])}`);
      return { periode_a: await summarize(...a), periode_b: await summarize(...b) };
    },

    get_recovery_trend(args) {
      const days = Math.min(90, Math.max(7, Math.round(Number(args.days)) || 7));
      const from = addDays(state.today, -(days - 1));
      const trend = (key: Parameters<typeof metricTrend>[1]) => {
        const t = metricTrend(state.metrics, key, from, state.today);
        return t.sufficient
          ? { ...t, points: t.points.slice(-14) }
          : { ...t, note: "Données insuffisantes pour établir une tendance (4 mesures minimum)." };
      };
      const measured = state.metrics.filter((m) => m.date >= from).length;
      cite(`Récupération du ${DAY(from)} au ${DAY(state.today)} (${measured} jour(s) mesuré(s))`);
      return {
        periode: { from, to: state.today },
        vfc_ms: trend("hrv_ms"),
        fc_repos: trend("resting_hr"),
        sommeil_min: trend("sleep_duration_minutes"),
        score_recuperation: trend("recovery_score"),
        stress_garmin: trend("avg_stress"),
        charge: loadSummary(state.load, state.activities, state.today),
      };
    },

    async get_planned_sessions(args) {
      const [from, to] = range(args.from, args.to);
      const list = state.activities.filter(
        (a) => a.status === "planned" && a.date >= from && a.date <= to
      );
      cite(`Planning du ${DAY(from)} au ${DAY(to)}`);
      return {
        seances: list.map((a) => ({
          ...briefActivity(a),
          modifiable: a.date >= state.today,
          origine: a.plan_id ? "plan du coach" : "ajoutée par l'athlète",
        })),
      };
    },

    get_weather(args) {
      const weather = weatherDays(state, Math.min(7, Math.max(1, Number(args.days) || 3)));
      if (!weather) return { indisponible: "Localisation ou prévisions absentes." };
      cite(`Météo ${weather.lieu ?? "locale"}`);
      return weather;
    },

    compute_targets(args) {
      if (!INTENSITIES.includes(args.intensity as Intensity)) throw new Error("Intensité inconnue.");
      const target = computeTarget(state, String(args.sport), args.intensity as Intensity);
      if (target.basis.length) cite(`Zones : ${target.basis.join(" ; ")}`);
      return target;
    },

    get_plan_frame(args) {
      const start = isIsoDate(args.start_date) ? args.start_date : undefined;
      const frame = buildPlanFrame(state, Number(args.weeks), start);
      cite(`Point de départ du plan : ${frame.basis}`);
      return {
        ...frame,
        start_date: frame.weeks[0].start,
        regles:
          "Une séance intense par jour au plus, pas trois jours intenses d'affilée, 2 jours légers (45 min max) ou de repos par semaine, séances conservées comptées dans la charge.",
        tss_par_heure:
          "récupération 30, endurance 50, tempo 65, seuil 75, VO2max et anaérobie 80 (séance complète)",
      };
    },

    propose_plan: (args) => submit(() => {
      const { plan, errors } = validatePlan(args, state);
      return { value: plan && { type: "plan", plan }, errors };
    }),

    propose_adaptation: (args) => submit(() => {
      const { adaptation, errors } = validateAdaptation(args, state);
      return { value: adaptation && { type: "adaptation", adaptation }, errors };
    }),

    async remember_fact(args) {
      const content = String(args.content ?? "").trim().slice(0, 300);
      const category = args.category as CoachMemoryCategory;
      if (!content || !["injury", "equipment", "constraint", "preference", "other"].includes(category))
        throw new Error("Fait ou catégorie invalide.");
      if (state.memories.some((m) => normalize(m.content) === normalize(content)))
        return { deja_connu: true };
      const asked = Math.round(Number(args.review_in_days));
      const days = asked > 0 ? Math.min(asked, 365) : category === "injury" ? 14 : null;
      const row = {
        category,
        content,
        review_at: days ? addDays(state.today, days) : null,
      };
      const { data, error } = await supabase
        .from("coach_memories")
        .insert({ ...row, user_id: userId, source_message_id: options.sourceMessageId ?? null })
        .select("id")
        .single();
      if (error || !data) throw new Error("La mémorisation a échoué : ne dis pas que c'est retenu.");
      state.memories.unshift({ id: data.id, ...row });
      return { memorise: content, a_reverifier_le: row.review_at };
    },
  };

  function submit(check: () => { value: Proposal | null; errors: string[] }) {
    if (failedProposals >= MAX_PROPOSAL_ATTEMPTS)
      return { accepte: false, definitif: true, erreurs: ["Nombre d'essais dépassé."] };
    const { value, errors } = check();
    if (value) {
      proposal = value;
      return {
        accepte: true,
        etat: "Proposition affichée à l'athlète, en attente de son accord. Rien n'est au calendrier.",
        ...(value.type === "plan"
          ? {
              semaines: value.plan.weeks.map((w) => ({
                semaine: w.index,
                type: w.type,
                tss: w.total_tss,
                minutes: w.total_minutes,
              })),
            }
          : {}),
      };
    }
    failedProposals++;
    const last = failedProposals >= MAX_PROPOSAL_ATTEMPTS;
    return {
      accepte: false,
      erreurs: errors.slice(0, 15),
      consigne: last
        ? "Échec définitif : explique-le simplement et propose de préciser la demande."
        : "Corrige ces points et propose à nouveau.",
      ...(last ? { definitif: true } : {}),
    };
  }

  return {
    sources,
    get proposal() {
      return proposal;
    },
    /** Une proposition a été tentée sans jamais être valide. */
    get proposalFailed() {
      return failedProposals > 0 && proposal === null;
    },
    async execute(name: string, rawArguments: string): Promise<string> {
      const handler = Object.prototype.hasOwnProperty.call(handlers, name) ? handlers[name] : null;
      if (!handler) return JSON.stringify({ erreur: `Outil inconnu : ${name}` });
      let args: Args;
      try {
        const parsed = JSON.parse(rawArguments || "{}");
        args = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return JSON.stringify({ erreur: "Arguments illisibles ou tronqués. Refais l'appel." });
      }
      try {
        return JSON.stringify(await handler(args));
      } catch (error) {
        return JSON.stringify({ erreur: error instanceof Error ? error.message : "Échec" });
      }
    },
  };
}
export type Toolkit = ReturnType<typeof createToolkit>;
