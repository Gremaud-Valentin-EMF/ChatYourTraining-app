import { NextResponse } from "next/server";
import type OpenAI from "openai";
import { createClient } from "@/lib/supabase/server";
import { runCoach } from "@/lib/coach/agent";
import { loadAthleteState } from "@/lib/coach/athlete-state";
import { buildDossier } from "@/lib/coach/dossier";
import { getLLM } from "@/lib/coach/llm";
import { buildSystemMessage } from "@/lib/coach/prompt";
import {
  acceptedText,
  acceptProposal,
  isApproval,
  ProposalError,
  readAttachment,
  setProposalStatus,
  type Attachment,
} from "@/lib/coach/proposals";
import { hasRedFlag, MEDICAL_REPLY, medicalState } from "@/lib/coach/safety";
import { createToolkit } from "@/lib/coach/tools";
import { todayIn } from "@/lib/dates";
import type { Json } from "@/types/database";

export const maxDuration = 60;
const DEADLINE_MS = 55_000;
const HISTORY_LIMIT = 20;
const MAX_MESSAGE_LENGTH = 4000;
const UNAVAILABLE = "Le Coach IA est momentanément indisponible. Réessaie dans un instant.";

/**
 * Événements SSE : `session`, `status`, `content`, `message` (réponse enregistrée,
 * avec sa pièce jointe), `error`, puis `done`.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) return NextResponse.json({ error: "Message requis" }, { status: 400 });
  if (message.length > MAX_MESSAGE_LENGTH)
    return NextResponse.json({ error: "Message trop long" }, { status: 400 });

  let sessionId: string;
  if (body.sessionId) {
    const { data } = await supabase
      .from("chat_sessions")
      .select("id")
      .eq("id", String(body.sessionId))
      .eq("user_id", user.id)
      .maybeSingle();
    if (!data) return NextResponse.json({ error: "Conversation introuvable" }, { status: 404 });
    sessionId = data.id;
  } else {
    const { data, error } = await supabase
      .from("chat_sessions")
      .insert({ user_id: user.id, title: message.slice(0, 50) })
      .select("id")
      .single();
    if (error || !data)
      return NextResponse.json({ error: "Création de la conversation impossible" }, { status: 500 });
    sessionId = data.id;
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (event: Record<string, unknown>) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          open = false; // onglet fermé : on termine l'enregistrement sans émettre
        }
      };
      const saveReply = async (content: string, attachment: Attachment | null) => {
        const { data, error } = await supabase
          .from("chat_messages")
          .insert({
            session_id: sessionId,
            role: "assistant",
            content,
            attachment: attachment as unknown as Json,
          })
          .select("id, role, content, attachment, created_at")
          .single();
        if (error || !data) throw new Error("Réponse non enregistrée");
        send({ message: data });
        return data.id;
      };

      try {
        send({ session: sessionId, status: "Je consulte tes données…" });
        const { data: recent, error: historyError } = await supabase
          .from("chat_messages")
          .select("id, role, content, attachment")
          .eq("session_id", sessionId)
          .order("created_at", { ascending: false })
          .limit(HISTORY_LIMIT);
        if (historyError) throw new Error("Historique illisible");
        const history = (recent ?? []).reverse();

        // « Réessayer » après une panne : le message est déjà enregistré.
        const last = history[history.length - 1];
        const retried = last?.role === "user" && last.content === message;
        if (retried) history.pop();
        let userMessageId: string | null = retried ? last.id : null;
        const saveQuestion = async (snapshot: Json | null) => {
          if (userMessageId) {
            await supabase
              .from("chat_messages")
              .update({ context_snapshot: snapshot })
              .eq("id", userMessageId);
          } else {
            const { data, error } = await supabase
              .from("chat_messages")
              .insert({
                session_id: sessionId,
                role: "user",
                content: message,
                context_snapshot: snapshot,
              })
              .select("id")
              .single();
            if (error || !data) throw new Error("Message non enregistré");
            userMessageId = data.id;
          }
          await supabase
            .from("chat_sessions")
            .update({ updated_at: new Date().toISOString() })
            .eq("id", sessionId);
        };

        // 1. Symptôme grave : réponse fixe, sans modèle ni conseil (US-29).
        if (hasRedFlag(message)) {
          await saveQuestion(null);
          send({ content: MEDICAL_REPLY });
          await saveReply(MEDICAL_REPLY, null);
          return;
        }

        const proposals = history.flatMap((m) => {
          const attachment = readAttachment(m.attachment);
          return attachment && attachment.type !== "sources" ? [{ id: m.id, attachment }] : [];
        });
        const lastProposal = proposals[proposals.length - 1];
        const medical = medicalState(
          history.filter((m) => m.role === "user").map((m) => m.content)
            .concat(message)
        );

        // 2. « Ok » juste après une proposition : on l'applique (US-28).
        const previous = history[history.length - 1];
        if (
          medical !== "active" &&
          lastProposal?.attachment.status === "pending" &&
          previous?.id === lastProposal.id &&
          isApproval(message)
        ) {
          await saveQuestion(null);
          let reply: string;
          try {
            const result = await acceptProposal(supabase, lastProposal.id, todayIn(body.timezone));
            reply = acceptedText(result);
            send({ proposal: { id: lastProposal.id, status: "accepted" } });
          } catch (error) {
            if (!(error instanceof ProposalError)) throw error;
            reply = error.message;
          }
          send({ content: reply });
          await saveReply(reply, null);
          return;
        }

        // 3. Réponse du modèle, sur un dossier reconstruit à chaque message (US-30).
        const state = await loadAthleteState(supabase, user.id, body.timezone);
        const dossier = buildDossier(state);
        await saveQuestion(dossier as unknown as Json);

        const llm = getLLM();
        const toolkit = createToolkit({
          supabase,
          userId: user.id,
          state,
          sourceMessageId: userMessageId,
        });
        const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
          {
            role: "system",
            content: buildSystemMessage(dossier, {
              proposal: lastProposal?.attachment,
              medical,
            }),
          },
          ...history
            .filter((m) => m.role !== "system")
            .map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
          { role: "user", content: message },
        ];
        const startedAt = Date.now();
        const result = await runCoach({
          llm,
          messages,
          toolkit,
          useTools: medical !== "active",
          onText: (content) => send({ content }),
          onStatus: (status) => send({ status }),
          signal: AbortSignal.timeout(DEADLINE_MS),
        });
        // Mesures d'usage uniquement : aucun contenu de santé dans les journaux.
        console.info("coach", {
          model: llm.model,
          ms: Date.now() - startedAt,
          tools: result.tools,
          ...result.tokens,
        });

        const load = state.load[state.load.length - 1];
        const recovery = dossier.recuperation.score;
        const sources = [
          load && `TSB ${load.tsb}, CTL ${load.ctl}, ATL ${load.atl} (${load.date})`,
          recovery &&
            `Récupération ${recovery.value} % (${[dossier.recuperation.source_du_score, recovery.date].filter(Boolean).join(", ")})`,
          ...toolkit.sources,
        ].filter((s): s is string => Boolean(s));
        const attachment: Attachment = toolkit.proposal
          ? { ...toolkit.proposal, status: "pending", sources }
          : { type: "sources", sources };
        await saveReply(result.text, attachment);

        // Une nouvelle proposition remplace celles restées en attente.
        if (toolkit.proposal) {
          for (const p of proposals.filter((x) => x.attachment.status === "pending")) {
            if (await setProposalStatus(supabase, p.id, "replaced"))
              send({ proposal: { id: p.id, status: "replaced" } });
          }
        }
      } catch (error) {
        console.error("Coach indisponible :", error instanceof Error ? error.message : "inconnu");
        send({ error: UNAVAILABLE });
      } finally {
        send({ done: true });
        if (open) controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

// Get chat history
export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get("sessionId");

    if (sessionId) {
      // Get messages for specific session
      const { data: messages, error } = await supabase
        .from("chat_messages")
        .select("*")
        .eq("session_id", sessionId)
        .order("created_at", { ascending: true });

      if (error) {
        return NextResponse.json(
          { error: "Failed to fetch messages" },
          { status: 500 }
        );
      }

      return NextResponse.json({ messages });
    } else {
      // Get all sessions (exclude archived by default)
      const showArchived = searchParams.get("showArchived") === "true";
      const { data: sessions, error } = await supabase
        .from("chat_sessions")
        .select("*")
        .eq("user_id", user.id)
        .eq("is_archived", showArchived)
        .order("updated_at", { ascending: false })
        .limit(20);

      if (error) {
        return NextResponse.json(
          { error: "Failed to fetch sessions" },
          { status: 500 }
        );
      }

      return NextResponse.json({ sessions });
    }
  } catch (error) {
    console.error("Chat GET error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// Rename or archive a session
export async function PATCH(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { sessionId, title, is_archived } = body;

    if (!sessionId) {
      return NextResponse.json({ error: "sessionId required" }, { status: 400 });
    }

    const updates: Record<string, unknown> = {};
    if (typeof title === "string") {
      updates.title = title;
    }
    if (typeof is_archived === "boolean") {
      updates.is_archived = is_archived;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any)
      .from("chat_sessions")
      .update(updates)
      .eq("id", sessionId)
      .eq("user_id", user.id);

    if (error) {
      return NextResponse.json({ error: "Failed to update session" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Chat PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// Delete a session
export async function DELETE(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get("sessionId");

    if (!sessionId) {
      return NextResponse.json({ error: "sessionId required" }, { status: 400 });
    }

    // Les messages suivent la conversation (ON DELETE CASCADE).
    const { error } = await supabase
      .from("chat_sessions")
      .delete()
      .eq("id", sessionId)
      .eq("user_id", user.id);

    if (error) {
      return NextResponse.json({ error: "Failed to delete session" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Chat DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
