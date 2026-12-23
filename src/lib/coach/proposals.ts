/** Cycle de vie des propositions : en attente → acceptée, refusée ou remplacée. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import type { Adaptation, Plan } from "./plan-validator";
import { normalize } from "./safety";

type DB = SupabaseClient<Database>;
type Status = "pending" | "accepted" | "refused" | "replaced";

export type Attachment = { sources?: string[] } & (
  | { type: "sources" }
  | { type: "plan"; status: Status; plan: Plan }
  | { type: "adaptation"; status: Status; adaptation: Adaptation }
);

export function readAttachment(value: Json | null | undefined): Attachment | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return ["sources", "plan", "adaptation"].includes(String(value.type))
    ? (value as unknown as Attachment)
    : null;
}

/** « Ok », « vas-y », « je valide »… et rien d'autre dans le message. */
export function isApproval(message: string): boolean {
  const text = normalize(message).replace(/[^a-z' -]/g, " ").replace(/\s+/g, " ").trim();
  return /^(oui |ok |super |parfait )*(oui|ok|okay|d'accord|go|valide|je valide|vas-y|vas y|c'est bon|parfait|super|ca marche|ca me va|j'accepte|accepte|accepter ce plan|applique)( merci| coach| pour moi)*$/.test(
    text
  );
}

export class ProposalError extends Error {
  constructor(
    message: string,
    public status = 409
  ) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  proposal_not_pending: "Cette proposition a déjà été traitée.",
  past_session: "Cette proposition contient une date passée. Demande au coach de la mettre à jour.",
  session_not_modifiable:
    "Une des séances a changé ou n'est plus modifiable. Demande une nouvelle adaptation.",
};

export async function acceptProposal(
  supabase: DB,
  messageId: string,
  today: string
): Promise<{ type: "plan" | "adaptation"; count: number }> {
  // RLS limite la lecture aux conversations de l'utilisateur connecté.
  const { data: message } = await supabase
    .from("chat_messages")
    .select("id, attachment")
    .eq("id", messageId)
    .maybeSingle();
  const attachment = readAttachment(message?.attachment);
  if (!attachment || attachment.type === "sources")
    throw new ProposalError("Proposition introuvable.", 404);
  if (attachment.status !== "pending") throw new ProposalError(MESSAGES.proposal_not_pending);

  const { data: sports } = await supabase.from("sports").select("id, name");
  const sportId = (slug: string) => {
    const id = sports?.find((s) => s.name === slug)?.id;
    if (!id) throw new ProposalError(`Sport indisponible : ${slug}.`, 500);
    return id;
  };

  let result;
  if (attachment.type === "plan") {
    const sessions = attachment.plan.weeks
      .flatMap((w) => w.sessions)
      .map((s) => ({
        sport_id: sportId(s.sport),
        title: s.title,
        description: [s.description, s.weather_note].filter(Boolean).join("\n\n"),
        date: s.date,
        duration_minutes: s.duration_minutes,
        intensity: s.intensity,
        tss: s.tss,
      }));
    result = await supabase.rpc("accept_training_plan", {
      p_message_id: messageId,
      p_plan_id: crypto.randomUUID(),
      p_today: today,
      p_sessions: sessions,
    });
  } else {
    const { changes } = attachment.adaptation;
    const { data: current } = await supabase
      .from("activities")
      .select("id, title, scheduled_date, planned_duration_minutes")
      .in(
        "id",
        changes.map((c) => c.activity_id)
      );
    // Une séance retouchée à la main entre-temps ne doit pas être écrasée.
    for (const c of changes) {
      const now = current?.find((a) => a.id === c.activity_id);
      if (
        !now ||
        now.title !== c.before.title ||
        now.scheduled_date !== c.before.date ||
        now.planned_duration_minutes !== c.before.duration_minutes
      )
        throw new ProposalError(MESSAGES.session_not_modifiable);
    }
    result = await supabase.rpc("apply_plan_adaptation", {
      p_message_id: messageId,
      p_today: today,
      p_changes: changes.map((c) =>
        c.after
          ? {
              activity_id: c.activity_id,
              action: "update",
              sport_id: sportId(c.after.sport),
              title: c.after.title,
              description: c.after.description,
              date: c.after.date,
              duration_minutes: c.after.duration_minutes,
              intensity: c.after.intensity,
              tss: c.after.tss,
            }
          : { activity_id: c.activity_id, action: "cancel" }
      ),
    });
  }
  if (result.error) {
    const known = Object.keys(MESSAGES).find((k) => result.error!.message.includes(k));
    if (!known) console.error("Proposition non appliquée", result.error.code);
    throw new ProposalError(
      known ? MESSAGES[known] : "Le calendrier n'a pas pu être mis à jour. Réessaie.",
      known ? 409 : 500
    );
  }
  return { type: attachment.type, count: result.data ?? 0 };
}

export async function setProposalStatus(
  supabase: DB,
  messageId: string,
  status: "refused" | "replaced"
): Promise<boolean> {
  const { data } = await supabase
    .from("chat_messages")
    .select("attachment")
    .eq("id", messageId)
    .maybeSingle();
  const attachment = readAttachment(data?.attachment);
  if (!attachment || attachment.type === "sources" || attachment.status !== "pending") return false;
  const { error } = await supabase
    .from("chat_messages")
    .update({ attachment: { ...attachment, status } as unknown as Json })
    .eq("id", messageId);
  return !error;
}

export const acceptedText = (r: { type: string; count: number }) =>
  r.type === "plan"
    ? `C'est fait : ${r.count} séance${r.count > 1 ? "s sont" : " est"} dans ton calendrier. Dis-moi comment tu te sens après la première.`
    : `C'est fait : ${r.count} séance${r.count > 1 ? "s mises" : " mise"} à jour dans ton calendrier.`;
