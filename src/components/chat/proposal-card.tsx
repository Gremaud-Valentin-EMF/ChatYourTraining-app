"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";
import { formatDayFr } from "@/lib/dates";
import type { Attachment } from "@/lib/coach/proposals";
import type { AdaptationChange, PlanSession } from "@/lib/coach/plan-validator";
import { INTENSITY_OPTIONS } from "@/lib/sessions";

type Proposal = Exclude<Attachment, { type: "sources" }>;

const SPORT_FR: Record<string, string> = {
  running: "Course à pied",
  cycling: "Vélo",
  "mountain-biking": "VTT",
  walking: "Marche",
  hiking: "Randonnée",
  "alpine-skiing": "Ski alpin",
  "cross-country-skiing": "Ski de fond",
  strength: "Musculation",
  other: "Autre",
};
const STATUS_FR = {
  pending: "Proposé",
  accepted: "Au calendrier",
  refused: "Refusé",
  replaced: "Remplacé",
};
const intensityFr = (value: string | null) =>
  INTENSITY_OPTIONS.find((o) => o.value === value)?.label ?? "Non précisée";
const hours = (minutes: number) =>
  `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;

function Session({ session }: { session: PlanSession }) {
  return (
    <div className="rounded-xl bg-dark-100 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          <span className="text-muted">{formatDayFr(session.date)} · </span>
          {session.title}
        </span>
        <Badge variant="info">{session.duration_minutes} min</Badge>
      </div>
      <p className="mt-1 text-xs text-muted">
        {SPORT_FR[session.sport] ?? session.sport} • {intensityFr(session.intensity)} •{" "}
        {session.tss} TSS estimés
      </p>
      {session.description && <p className="mt-2 whitespace-pre-line">{session.description}</p>}
      {session.weather_note && <p className="mt-1 text-xs text-accent">{session.weather_note}</p>}
    </div>
  );
}

function Side({ session }: { session: AdaptationChange["before"] | PlanSession }) {
  return (
    <div className="flex-1 text-sm">
      <p className="font-medium">{session.title}</p>
      <p className="text-xs text-muted">
        {formatDayFr(session.date)} • {SPORT_FR[session.sport] ?? session.sport} •{" "}
        {session.duration_minutes ?? "?"} min • {intensityFr(session.intensity)}
      </p>
    </div>
  );
}

export function ProposalCard(props: {
  proposal: Proposal;
  busy: boolean;
  disabled: boolean;
  error?: string;
  onAccept: () => void;
  onAdapt: () => void;
  onRefuse: () => void;
}) {
  const { proposal, busy } = props;
  const [confirmRefuse, setConfirmRefuse] = useState(false);
  const isPlan = proposal.type === "plan";

  // Refusé ou remplacé : la carte disparaît (US-27), une ligne en garde la trace.
  if (proposal.status === "refused" || proposal.status === "replaced") {
    return (
      <p className="mb-4 ml-11 text-xs text-muted">
        {isPlan ? "Plan" : "Adaptation"} : {STATUS_FR[proposal.status].toLowerCase()}
      </p>
    );
  }
  const count = isPlan ? proposal.plan.weeks.length : proposal.adaptation.changes.length;

  return (
    <Card className="mb-6 border border-accent/30 bg-dark-50" data-testid="proposal">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase text-accent">
            {isPlan ? "Plan proposé" : "Adaptation proposée"}
          </p>
          <h3 className="text-lg font-semibold">
            {count} {isPlan ? "semaine" : "séance"}
            {count > 1 ? "s" : ""}
          </h3>
          <p className="text-sm text-muted">
            {isPlan ? proposal.plan.summary : proposal.adaptation.summary}
          </p>
        </div>
        <Badge variant="outline">{STATUS_FR[proposal.status]}</Badge>
      </div>

      {isPlan ? (
        <div className="space-y-3">
          {proposal.plan.weeks.map((week) => (
            <details key={week.index} open={week.index === 1}>
              <summary className="cursor-pointer font-semibold">
                Semaine {week.index}
                {week.focus && ` — ${week.focus}`}
                <span className="ml-2 text-xs font-normal text-muted">
                  {hours(week.total_minutes)} • {week.total_tss} TSS • {week.type}
                </span>
              </summary>
              <div className="mt-2 space-y-2">
                {week.sessions.length === 0 && (
                  <p className="text-sm text-muted">Semaine de repos</p>
                )}
                {week.sessions.map((s, i) => (
                  <Session key={`${s.date}-${i}`} session={s} />
                ))}
              </div>
            </details>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {proposal.adaptation.changes.map((change) => (
            <div key={change.activity_id} className="rounded-xl bg-dark-100 p-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Side session={change.before} />
                <ArrowRight className="h-4 w-4 flex-shrink-0 rotate-90 text-accent sm:rotate-0" />
                {change.after ? (
                  <Side session={change.after} />
                ) : (
                  <p className="flex-1 text-sm font-medium text-warning">Séance annulée</p>
                )}
              </div>
              {change.after?.description &&
                change.after.description !== change.before.description && (
                  <p className="mt-2 whitespace-pre-line text-sm">{change.after.description}</p>
                )}
              {change.reason && <p className="mt-2 text-xs text-muted">{change.reason}</p>}
            </div>
          ))}
        </div>
      )}

      {props.error && (
        <p role="alert" className="mt-3 text-sm text-error">
          {props.error}
        </p>
      )}

      {proposal.status === "pending" &&
        (confirmRefuse ? (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <span className="text-sm">Refuser cette proposition ?</span>
            <Button variant="secondary" onClick={props.onRefuse} disabled={busy}>
              Oui, refuser
            </Button>
            <Button variant="ghost" onClick={() => setConfirmRefuse(false)} disabled={busy}>
              Annuler
            </Button>
          </div>
        ) : (
          <>
            {isPlan && (
              <p className="mt-4 text-xs text-muted">
                Accepter remplace les séances à venir d&apos;un ancien plan du coach. Celles que tu
                as ajoutées toi-même sont conservées.
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button onClick={props.onAccept} disabled={busy || props.disabled}>
                {busy ? "Ajout…" : isPlan ? "Accepter ce plan" : "Appliquer"}
              </Button>
              <Button
                variant="secondary"
                onClick={props.onAdapt}
                disabled={busy || props.disabled}
              >
                Adapter
              </Button>
              <Button variant="ghost" onClick={() => setConfirmRefuse(true)} disabled={busy}>
                Refuser
              </Button>
            </div>
          </>
        ))}
    </Card>
  );
}
