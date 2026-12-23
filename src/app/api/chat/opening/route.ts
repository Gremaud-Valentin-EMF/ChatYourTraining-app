import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadAthleteState } from "@/lib/coach/athlete-state";
import { buildAlerts, buildWelcome } from "@/lib/coach/dossier";

/** Ouverture du chat : alertes du jour et, une seule fois, message de bienvenue. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const body = await request.json().catch(() => ({}));

  const state = await loadAthleteState(supabase, user.id, body?.timezone);
  let welcomeSessionId: string | null = null;

  // La mise à jour conditionnelle garantit un seul accueil, même avec deux onglets.
  const { data: firstVisit } = await supabase
    .from("users")
    .update({ coach_welcomed_at: new Date().toISOString() })
    .eq("id", user.id)
    .is("coach_welcomed_at", null)
    .select("id");
  if (firstVisit?.length) {
    const { data: existing } = await supabase
      .from("chat_sessions")
      .select("id")
      .eq("user_id", user.id)
      .limit(1);
    if (!existing?.length) {
      const { data: session } = await supabase
        .from("chat_sessions")
        .insert({ user_id: user.id, title: "Bienvenue" })
        .select("id")
        .single();
      if (session) {
        await supabase.from("chat_messages").insert({
          session_id: session.id,
          role: "assistant",
          content: buildWelcome(state),
        });
        welcomeSessionId = session.id;
      }
    }
  }
  return NextResponse.json({ alerts: buildAlerts(state), welcomeSessionId });
}
