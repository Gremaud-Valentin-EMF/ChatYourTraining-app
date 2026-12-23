"use client";

import { useEffect, useState, useCallback, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { MessageSquare, X } from "lucide-react";
import { Button, Spinner } from "@/components/ui";
import {
  TrainingLoadChart,
  RecoveryGauge,
  NextObjective,
  TodayWorkout,
  HealthSummary,
  WeekCalendar,
} from "@/components/dashboard";
import { DailyFatigueModal } from "@/components/dashboard/daily-fatigue-modal";
import { formatDateShort, getRecoverySourceLabel, toLocalDateString } from "@/lib/utils";
import {
  getLoadAlert,
  isTooHardToday,
  pickActiveObjective,
  summarizeWeek,
  upcomingObjectives,
} from "@/lib/dashboard";
import { getPlannedTss } from "@/lib/sessions";
import { extendTrainingLoad } from "@/lib/calculations/training-load";

interface TrainingLoadDataPoint {
  date: string;
  atl: number;
  ctl: number;
  tsb: number;
}

interface WeekActivity {
  id: string;
  sport: string;
  title: string;
  status: "planned" | "completed" | "skipped";
  intensity?: string | null;
}

interface WeekDayData {
  date: Date;
  dayName: string;
  dayNumber: number;
  isToday: boolean;
  activities: WeekActivity[];
}

interface RecoveryContext {
  score: number | null;
  average7d: number | null;
  deltaPercent: number | null;
  /** Jour de la mesure affichée. */
  date: string | null;
  source: string | null;
}

interface HealthContext {
  hrv?: number;
  hrvBaseline?: number;
  hrvDeltaPct?: number;
  restingHr?: number;
  restingHrTrend?: number;
  sleepHours?: number;
  sleepDebtHours?: number;
  sleepTrendHours?: number;
  stress?: number;
}

interface ObjectiveInsights {
  completion: number;
  completedMinutes: number;
  totalMinutes: number;
  confidenceScore: number;
  confidenceLabel: "Haute" | "Moyenne" | "Faible";
}

interface DailyMetric {
  date: string;
  recovery_score?: number | null;
  hrv_ms?: number | null;
  resting_hr?: number | null;
  sleep_duration_minutes?: number | null;
  sleep_score?: number | null;
  avg_stress?: number | null;
  recovery_source?: string | null;
}

function WelcomeBanner({ name }: { name: string }) {
  const searchParams = useSearchParams();
  const [dismissed, setDismissed] = useState(false);

  const showWelcome = searchParams.get("welcome") === "1";

  useEffect(() => {
    if (sessionStorage.getItem("welcome_shown")) setDismissed(true);
  }, []);

  const dismiss = () => {
    sessionStorage.setItem("welcome_shown", "1");
    setDismissed(true);
  };

  if (!showWelcome || dismissed) return null;

  return (
    <div className="relative flex items-center justify-between gap-4 p-4 bg-accent/10 border border-accent/30 rounded-2xl">
      <div className="flex items-center gap-3">
        <div className="p-2 bg-accent/20 rounded-xl shrink-0">
          <MessageSquare className="h-5 w-5 text-accent" />
        </div>
        <div>
          <p className="font-semibold text-sm">
            Bienvenue{name ? `, ${name}` : ""} !
          </p>
          <p className="text-xs text-muted">
            Votre profil est prêt — votre coach IA peut maintenant personnaliser vos conseils.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Link
          href="/chat"
          className="text-xs font-medium px-3 py-1.5 bg-accent text-dark rounded-lg hover:bg-accent/90 transition-colors"
        >
          Parler à votre coach
        </Link>
        <button onClick={dismiss} className="p-1 text-muted hover:text-foreground transition-colors">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const supabase = createClient();
  const [isLoading, setIsLoading] = useState(true);
  const [userData, setUserData] = useState<{
    fullName: string;
    objective: { name: string; date: string; priority: "A" | "B" | "C" } | null;
    todayWorkouts: Array<{
      id: string;
      sport: string;
      sportName: string;
      sportColor?: string;
      title: string;
      plannedDuration: number;
      actualDuration: number | null;
      intensity: string | null;
      tss: number;
      status: "planned" | "completed" | "skipped" | "in_progress";
    }>;
    recovery: RecoveryContext;
    healthData: HealthContext;
    objectiveInsights?: ObjectiveInsights;
    soonObjectives: Array<{ name: string; days: number }>;
  } | null>(null);
  const [trainingLoadData, setTrainingLoadData] = useState<
    TrainingLoadDataPoint[]
  >([]);
  // US-13: number of distinct days with a completed activity (gates the display).
  const [activityDays, setActivityDays] = useState(0);
  const [weekData, setWeekData] = useState<WeekDayData[]>([]);
  const [weekStats, setWeekStats] = useState({
    completedMinutes: 0,
    targetMinutes: 0,
    completedTss: 0,
    targetTss: 0,
    completedSessions: 0,
    targetSessions: 0,
  });
  const [isDailyFatigueModalOpen, setIsDailyFatigueModalOpen] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setIsLoading(false);
        return;
      }

      const today = toLocalDateString(new Date());
      const dayNames = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

      // Load user profile
      let fullName = "Athlète";
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: profile } = await (supabase as any)
          .from("users")
          .select("full_name")
          .eq("id", user.id)
          .limit(1);
        fullName = profile?.[0]?.full_name || "Athlète";
      } catch {
        // Ignore error
      }

      // Load next objective
      let objective: { name: string; date: string; priority: "A" | "B" | "C" } | null =
        null;
      let soonObjectives: Array<{ name: string; days: number }> = [];
      let objectiveInsights: ObjectiveInsights | undefined;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: objData } = await (supabase as any)
          .from("objectives")
          .select("name, event_date, priority")
          .eq("user_id", user.id)
          .gte("event_date", today)
          .order("event_date");
        const active = pickActiveObjective<{
          name: string;
          event_date: string;
          priority: "A" | "B" | "C";
        }>(objData ?? [], today);
        if (active) {
          objective = {
            name: active.name,
            date: active.event_date,
            priority: active.priority,
          };
        }
        soonObjectives = upcomingObjectives<{
          name: string;
          event_date: string;
          priority: string;
        }>(
          objData ?? [],
          today
        ).map(({ name, days }) => ({ name, days }));
      } catch {
        // No objective found
      }
      if (objective) {
        try {
          const objectiveDate = new Date(objective.date);
          const planStart = new Date(objectiveDate);
          planStart.setDate(planStart.getDate() - 70);

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data: planActivities } = await (supabase as any)
            .from("activities")
            .select(
              "scheduled_date, planned_duration_minutes, actual_duration_minutes, status, intensity"
            )
            .eq("user_id", user.id)
            .gte("scheduled_date", toLocalDateString(planStart))
            .lte("scheduled_date", objective.date);

          if (planActivities && planActivities.length > 0) {
            let totalMinutes = 0;
            let completedMinutes = 0;
            let keySessions = 0;
            let completedKeySessions = 0;
            const todayDate = new Date();

            planActivities.forEach(
              (activity: {
                scheduled_date: string;
                planned_duration_minutes: number | null;
                actual_duration_minutes: number | null;
                status: string;
                intensity: string | null;
              }) => {
                const plannedMinutes =
                  activity.planned_duration_minutes ??
                  activity.actual_duration_minutes ??
                  0;
                totalMinutes += plannedMinutes;

                const scheduledDate = new Date(activity.scheduled_date);
                if (
                  activity.status === "completed" &&
                  scheduledDate <= todayDate
                ) {
                  completedMinutes +=
                    activity.actual_duration_minutes ?? plannedMinutes;
                }

                if (
                  activity.intensity &&
                  ["tempo", "threshold", "vo2max", "anaerobic"].includes(
                    activity.intensity
                  )
                ) {
                  keySessions += 1;
                  if (activity.status === "completed") {
                    completedKeySessions += 1;
                  }
                }
              }
            );

            const completionRatio =
              totalMinutes > 0
                ? Math.min(1, completedMinutes / totalMinutes)
                : 0;
            const confidenceRaw =
              keySessions > 0
                ? completedKeySessions / keySessions
                : completionRatio;
            const confidenceScore = Math.round(confidenceRaw * 100);

            let confidenceLabel: "Haute" | "Moyenne" | "Faible" = "Moyenne";
            if (confidenceScore >= 75) confidenceLabel = "Haute";
            else if (confidenceScore < 50) confidenceLabel = "Faible";

            objectiveInsights = {
              completion: completionRatio,
              completedMinutes,
              totalMinutes,
              confidenceScore,
              confidenceLabel,
            };
          }
        } catch {
          // Unable to compute plan insights, leave undefined
        }
      }

      // Load sports for mapping
      const sportMap: Record<
        string,
        { name: string; nameFr: string; color?: string }
      > = {};
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: sports } = await (supabase as any)
          .from("sports")
          .select("id, name, name_fr, color");
        sports?.forEach(
          (s: {
            id: string;
            name: string;
            name_fr: string;
            color: string;
          }) => {
            sportMap[s.id] = {
              name: s.name,
              nameFr: s.name_fr,
              color: s.color,
            };
          }
        );
      } catch {
        // Ignore
      }

      // Load today's workouts
      let todayWorkouts: Array<{
        id: string;
        sport: string;
        sportName: string;
        sportColor?: string;
        title: string;
        plannedDuration: number;
        actualDuration: number | null;
        intensity: string | null;
        tss: number;
        status: "planned" | "completed" | "skipped" | "in_progress";
      }> = [];
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: activities } = await (supabase as any)
          .from("activities")
          .select(
            "id, title, planned_duration_minutes, actual_duration_minutes, intensity, tss, status, sport_id, manual:raw_data->_manual"
          )
          .eq("user_id", user.id)
          .eq("scheduled_date", today);

        if (activities && activities.length > 0) {
          // Sort by status priority: completed > in_progress > planned > skipped
          const statusPriority = { completed: 0, in_progress: 1, planned: 2, skipped: 3 };
          const sorted = activities.sort(
            (
              a: {
                id: string;
                title: string;
                planned_duration_minutes: number | null;
                actual_duration_minutes: number | null;
                intensity: string | null;
                tss: number | null;
                status: string;
                sport_id: string | null;
              },
              b: {
                id: string;
                title: string;
                planned_duration_minutes: number | null;
                actual_duration_minutes: number | null;
                intensity: string | null;
                tss: number | null;
                status: string;
                sport_id: string | null;
              }
            ) =>
              (statusPriority[a.status as keyof typeof statusPriority] ?? 4) -
              (statusPriority[b.status as keyof typeof statusPriority] ?? 4)
          );

          todayWorkouts = sorted.map(
            (activity: {
              id: string;
              title: string;
              planned_duration_minutes: number | null;
              actual_duration_minutes: number | null;
              intensity: string | null;
              tss: number | null;
              status: string;
              sport_id: string | null;
              manual?: unknown;
            }) => {
            const sport = activity.sport_id ? sportMap[activity.sport_id] : undefined;
            return {
              id: activity.id,
              sport: sport?.name || "other",
              sportName: sport?.nameFr || "Autre",
              sportColor: sport?.color,
              title: activity.title,
              plannedDuration:
                activity.planned_duration_minutes ||
                activity.actual_duration_minutes ||
                0,
              actualDuration: activity.actual_duration_minutes || null,
              intensity: activity.intensity,
              tss:
                (activity.status === "completed"
                  ? activity.tss
                  : getPlannedTss(activity)) || 0,
              status: activity.status as
                | "planned"
                | "completed"
                | "skipped"
                | "in_progress",
            };
            }
          );
        }
      } catch {
        // No activity today
      }

      // Load recovery + health metrics history
      let healthData: HealthContext = {};
      let recovery: RecoveryContext = {
        score: null,
        average7d: null,
        deltaPercent: null,
        date: null,
        source: null,
      };
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: metricsData } = await (supabase as any)
          .from("daily_metrics")
          .select(
            "date, recovery_score, hrv_ms, resting_hr, sleep_duration_minutes, sleep_score, avg_stress, recovery_source"
          )
          .eq("user_id", user.id)
          .lte("date", today)
          .order("date", { ascending: false })
          .limit(14);

        // Une saisie de ressenti seule ne doit pas masquer la dernière mesure.
        const metrics: DailyMetric[] = ((metricsData ?? []) as DailyMetric[])
          .filter(
            (m) =>
              m.recovery_score != null ||
              m.hrv_ms != null ||
              m.resting_hr != null ||
              m.sleep_duration_minutes != null
          )
          .slice(0, 7);
        const latestMetrics = metrics[0];
        if (latestMetrics) {
          const averageRecoveryValues = metrics
            .map((m) => m.recovery_score)
            .filter((v): v is number => typeof v === "number");
          const averageRecovery =
            averageRecoveryValues.length > 0
              ? averageRecoveryValues.reduce((sum, value) => sum + value, 0) /
                averageRecoveryValues.length
              : null;

          const hrvValues = metrics
            .map((m) => m.hrv_ms)
            .filter((v): v is number => typeof v === "number");
          const hrvBaseline =
            hrvValues.length > 0
              ? hrvValues.reduce((sum, value) => sum + value, 0) /
                hrvValues.length
              : undefined;

          const hrvDeltaPct =
            latestMetrics.hrv_ms && hrvBaseline
              ? ((latestMetrics.hrv_ms - hrvBaseline) / hrvBaseline) * 100
              : undefined;

          const restingHrTrend =
            latestMetrics.resting_hr !== null &&
            latestMetrics.resting_hr !== undefined &&
            metrics[1]?.resting_hr !== undefined &&
            metrics[1]?.resting_hr !== null
              ? latestMetrics.resting_hr - metrics[1].resting_hr
              : undefined;

          const latestSleepMinutes =
            typeof latestMetrics.sleep_duration_minutes === "number"
              ? latestMetrics.sleep_duration_minutes
              : null;

          const sleepHours =
            latestSleepMinutes !== null ? latestSleepMinutes / 60 : undefined;

          const sleepTrendHours =
            latestSleepMinutes !== null &&
            typeof metrics[1]?.sleep_duration_minutes === "number"
              ? (latestSleepMinutes - metrics[1].sleep_duration_minutes) / 60
              : undefined;

          const debtSample = metrics
            .slice(1, 4)
            .filter((m) => typeof m.sleep_duration_minutes === "number");
          const sleepDebtMinutes = debtSample.reduce((sum, metric) => {
            if (
              metric.sleep_duration_minutes !== null &&
              metric.sleep_duration_minutes !== undefined
            ) {
              return sum + metric.sleep_duration_minutes;
            }
            return sum;
          }, 0);
          const expectedMinutes = debtSample.length * 8 * 60;
          const sleepDebtHours =
            debtSample.length > 0
              ? Math.max(0, (expectedMinutes - sleepDebtMinutes) / 60)
              : undefined;

          const latestRecoveryScore =
            typeof latestMetrics.recovery_score === "number"
              ? latestMetrics.recovery_score
              : null;

          recovery = {
            score: latestRecoveryScore,
            average7d: averageRecovery,
            deltaPercent:
              averageRecovery && latestRecoveryScore !== null
                ? ((latestRecoveryScore - averageRecovery) / averageRecovery) *
                  100
                : null,
            date: latestMetrics.date,
            source: latestMetrics.recovery_source ?? null,
          };

          healthData = {
            hrv: latestMetrics.hrv_ms || undefined,
            hrvBaseline,
            hrvDeltaPct,
            restingHr: latestMetrics.resting_hr || undefined,
            restingHrTrend,
            sleepHours,
            sleepDebtHours,
            sleepTrendHours,
            stress: latestMetrics.avg_stress ?? undefined,
          };
        }
      } catch {
        // No metrics available
      }

      // US-13 / AC4: read pre-computed CTL/ATL/TSB from `training_load` (no
      // on-the-fly recompute) so the dashboard renders fast. The series is kept
      // up to date by recomputeAndStoreTrainingLoad on every activity mutation.
      let currentCtl: number | null = null;
      try {
        /* eslint-disable @typescript-eslint/no-explicit-any */
        const chartWindowStart = new Date();
        chartWindowStart.setDate(chartWindowStart.getDate() - 70);

        const { data: loadRows } = await (supabase as any)
          .from("training_load")
          .select("date, daily_tss, atl, ctl, tsb")
          .eq("user_id", user.id)
          .gte("date", toLocalDateString(chartWindowStart))
          .order("date");

        // Total distinct activity days across all history (gates the display).
        const { count: totalActivityDays } = await (supabase as any)
          .from("training_load")
          .select("date", { count: "exact", head: true })
          .eq("user_id", user.id)
          .gt("daily_tss", 0);

        setActivityDays(totalActivityDays || 0);

        if (loadRows && loadRows.length > 0) {
          const series = extendTrainingLoad(
            loadRows.map(
              (r: { date: string; atl: number; ctl: number; tsb: number }) => ({
                date: r.date,
                atl: Number(r.atl),
                ctl: Number(r.ctl),
                tsb: Number(r.tsb),
              })
            ),
            today
          );
          currentCtl = series[series.length - 1]?.ctl ?? null;
          setTrainingLoadData(series);
        } else {
          setTrainingLoadData([]);
        }
      } catch (err) {
        console.error("Dashboard - Error loading training load:", err);
        setTrainingLoadData([]);
        setActivityDays(0);
      }
      /* eslint-enable @typescript-eslint/no-explicit-any */

      // Load week activities
      const todayDate = new Date();
      const dayOfWeek = todayDate.getDay();
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      const monday = new Date(todayDate);
      monday.setDate(todayDate.getDate() + mondayOffset);
      const sunday = new Date(monday);
      sunday.setDate(monday.getDate() + 6);

      const weekStart = toLocalDateString(monday);
      const weekEnd = toLocalDateString(sunday);

      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: weekActivities } = await (supabase as any)
          .from("activities")
          .select(
            "id, title, scheduled_date, status, sport_id, planned_duration_minutes, actual_duration_minutes, tss, intensity, manual:raw_data->_manual"
          )
          .eq("user_id", user.id)
          .gte("scheduled_date", weekStart)
          .lte("scheduled_date", weekEnd)
          .order("scheduled_date");

        const { data: volumes } = await supabase
          .from("user_sports")
          .select("target_hours_per_week")
          .eq("user_id", user.id);
        // Le volume du profil est global et recopié sur chaque sport.
        const profileHours = Math.max(
          0,
          ...(volumes ?? []).map((v) => Number(v.target_hours_per_week) || 0)
        );

        // Group activities by date
        const activitiesByDate: Record<string, typeof weekActivities> = {};
        weekActivities?.forEach((a: { scheduled_date: string }) => {
          if (!activitiesByDate[a.scheduled_date]) {
            activitiesByDate[a.scheduled_date] = [];
          }
          activitiesByDate[a.scheduled_date].push(a);
        });

        // Build week data
        const week: WeekDayData[] = [];

        for (let i = 0; i < 7; i++) {
          const date = new Date(monday);
          date.setDate(monday.getDate() + i);
          const dateStr = toLocalDateString(date);
          const dayActivities = activitiesByDate[dateStr] || [];

          week.push({
            date,
            dayName: dayNames[i],
            dayNumber: date.getDate(),
            isToday: dateStr === today,
            activities: dayActivities.map(
              (a: {
                id: string;
                title: string;
                sport_id: string;
                status: string;
                intensity: string | null;
              }) => ({
                id: a.id,
                sport: sportMap[a.sport_id]?.name || "other",
                sportColor: sportMap[a.sport_id]?.color,
                title: a.title,
                // Map "in_progress" to "planned" for display
                status: (a.status === "in_progress" ? "planned" : a.status) as
                  | "planned"
                  | "completed"
                  | "skipped",
                intensity: a.intensity,
              })
            ),
          });
        }

        setWeekData(week);
        setWeekStats(
          summarizeWeek(
            (weekActivities ?? []).map(
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (a: any) => ({ ...a, planned_tss: getPlannedTss(a) })
            ),
            profileHours || null,
            currentCtl
          )
        );
      } catch {
        // Initialize empty week
        const week: WeekDayData[] = [];
        for (let i = 0; i < 7; i++) {
          const date = new Date(monday);
          date.setDate(monday.getDate() + i);
          week.push({
            date,
            dayName: dayNames[i],
            dayNumber: date.getDate(),
            isToday: toLocalDateString(date) === today,
            activities: [],
          });
        }
        setWeekData(week);
        setWeekStats({
          completedMinutes: 0,
          targetMinutes: 0,
          completedTss: 0,
          targetTss: 0,
          completedSessions: 0,
          targetSessions: 0,
        });
      }

      setUserData({
        fullName,
        objective,
        todayWorkouts,
        recovery,
        healthData,
        objectiveInsights,
        soonObjectives,
      });
    } catch (error) {
      console.error("Error loading dashboard data:", error);
    } finally {
      setIsLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Check if first visit of the day for fatigue modal
  useEffect(() => {
    const checkFirstVisitToday = async () => {
      const today = toLocalDateString(new Date());
      const lastVisit = localStorage.getItem("lastDashboardVisit");

      // Only show modal if it's a new day
      if (lastVisit !== today && !isLoading) {
        // Check if user already has a fatigue entry for today
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return;

        const { data: todayMetrics } = await supabase
          .from("daily_metrics")
          .select("fatigue_level")
          .eq("user_id", user.id)
          .eq("date", today)
          .maybeSingle();

        // Garmin peut déjà avoir créé la ligne du jour : seul le ressenti compte.
        if (todayMetrics?.fatigue_level == null) {
          setIsDailyFatigueModalOpen(true);
        }

        // Mark today as visited
        localStorage.setItem("lastDashboardVisit", today);
      }
    };

    checkFirstVisitToday();
  }, [isLoading, supabase]);

  const handleSaveDailyFatigue = async (fatigue: number) => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const today = toLocalDateString(new Date());

      const { error } = await supabase
        .from("daily_metrics")
        .upsert(
          {
            user_id: user.id,
            date: today,
            fatigue_level: fatigue,
          },
          {
            onConflict: "user_id,date",
          }
        );

      if (error) {
        throw error;
      }

      // Reload data to reflect the new metric
      await loadData();
    } catch (error) {
      console.error("Error saving daily fatigue:", error);
      throw error;
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-96">
        <Spinner size="lg" />
      </div>
    );
  }

  const latestLoad =
    trainingLoadData.length > 0
      ? trainingLoadData[trainingLoadData.length - 1]
      : { atl: 0, ctl: 0, tsb: 0 };
  const todayStr = toLocalDateString(new Date());
  const recoveryIsToday = userData?.recovery.date === todayStr;
  // Sous 7 jours d'activité, le TSB n'est pas affiché : pas d'alerte non plus.
  const loadAlert = activityDays >= 7 ? getLoadAlert(latestLoad.tsb) : null;

  return (
    <div className="space-y-6">
      <Suspense fallback={null}>
        <WelcomeBanner name={userData?.fullName?.split(" ")[0] ?? ""} />
      </Suspense>

      {/* Header */}
      {/* <div className="mb-8">
        <h1 className="text-2xl font-bold mb-1">Bonjour, {firstName} 👋</h1>
        <p className="text-muted">
          {userData?.todayWorkouts && userData.todayWorkouts.length > 0
            ? `Prêt pour votre séance de ${userData.todayWorkouts[0].title} ?`
            : "Jour de repos aujourd'hui. Profitez-en pour récupérer !"}
        </p>
      </div> */}

      {userData?.soonObjectives.map((o) => (
        <div
          key={`${o.name}-${o.days}`}
          className="rounded-2xl border border-accent/30 bg-accent/10 p-4 text-sm font-semibold"
        >
          🎯 {o.name} : J-{o.days}
        </div>
      ))}

      {loadAlert && (
        <div
          role={loadAlert.level === "danger" ? "alert" : "status"}
          className={
            loadAlert.level === "danger"
              ? "flex flex-col gap-3 rounded-2xl border border-error/40 bg-error/10 p-4 text-sm text-error sm:flex-row sm:items-center sm:justify-between"
              : "rounded-2xl border border-secondary/40 bg-secondary/10 p-4 text-sm"
          }
        >
          <span>{loadAlert.message}</span>
          {loadAlert.level === "danger" && (
            <Link href="/chat" className="shrink-0 font-semibold underline">
              En parler au Coach IA
            </Link>
          )}
        </div>
      )}

      {/* Main grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Training Load Chart - spans 2 columns */}
        <TrainingLoadChart
          data={trainingLoadData}
          currentAtl={latestLoad.atl}
          currentCtl={latestLoad.ctl}
          currentTsb={latestLoad.tsb}
          activityDays={activityDays}
        />

        {/* Right column - Recovery and Objective */}
        <div className="space-y-6">
          <RecoveryGauge
            score={userData?.recovery?.score ?? null}
            average={userData?.recovery?.average7d ?? null}
            deltaPercent={userData?.recovery?.deltaPercent ?? null}
            staleDate={
              userData?.recovery.date && !recoveryIsToday
                ? formatDateShort(`${userData.recovery.date}T12:00:00`)
                : null
            }
            source={getRecoverySourceLabel(userData?.recovery.source)}
          />

          {userData?.objective ? (
            <NextObjective
              name={userData.objective.name}
              date={userData.objective.date}
              priority={userData.objective.priority}
              planCompletion={userData.objectiveInsights?.completion}
              planVolume={{
                completed: userData.objectiveInsights?.completedMinutes ?? 0,
                total: userData.objectiveInsights?.totalMinutes ?? 0,
              }}
              confidenceScore={userData.objectiveInsights?.confidenceScore}
              confidenceLabel={userData.objectiveInsights?.confidenceLabel}
            />
          ) : (
            <div className="bg-dark-card border border-dark-border rounded-2xl p-6">
              <h3 className="text-lg font-semibold mb-2">Prochain Objectif</h3>
              <p className="mb-4 text-sm text-muted">Aucun objectif défini</p>
              <Link href="/objectives">
                <Button size="sm">Créer mon premier objectif</Button>
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Second row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {userData?.todayWorkouts && userData.todayWorkouts.length > 0 ? (
          <TodayWorkout
            workouts={userData.todayWorkouts.map((w) => ({
              ...w,
              // Une mesure ancienne ne permet pas de juger la séance du jour.
              tooHard: isTooHardToday(
                recoveryIsToday ? userData.recovery.score : null,
                w
              ),
            }))}
          />
        ) : (
          <div className="bg-dark-card border border-dark-border rounded-2xl p-6">
            <h3 className="text-lg font-semibold mb-2">Séance du Jour</h3>
            <p className="text-muted text-sm">
              Aucune séance prévue aujourd&apos;hui. Profitez de ce jour de
              repos !
            </p>
          </div>
        )}

        <HealthSummary
          hrv={userData?.healthData.hrv}
          hrvBaseline={userData?.healthData.hrvBaseline}
          hrvDeltaPct={userData?.healthData.hrvDeltaPct}
          restingHr={userData?.healthData.restingHr}
          restingHrTrend={userData?.healthData.restingHrTrend}
          sleepHours={userData?.healthData.sleepHours}
          sleepDebtHours={userData?.healthData.sleepDebtHours}
          sleepTrendHours={userData?.healthData.sleepTrendHours}
          stress={userData?.healthData.stress}
        />
      </div>

      {/* Week calendar */}
      <WeekCalendar
        weekData={weekData}
        weeklyHours={{
          completed: weekStats.completedMinutes,
          target: weekStats.targetMinutes,
        }}
        weeklyTss={{
          completed: weekStats.completedTss,
          target: weekStats.targetTss,
        }}
        weeklySessions={{
          completed: weekStats.completedSessions,
          target: weekStats.targetSessions,
        }}
      />

      {/* Daily Fatigue Modal */}
      <DailyFatigueModal
        isOpen={isDailyFatigueModalOpen}
        onClose={() => setIsDailyFatigueModalOpen(false)}
        onSave={handleSaveDailyFatigue}
      />
    </div>
  );
}
