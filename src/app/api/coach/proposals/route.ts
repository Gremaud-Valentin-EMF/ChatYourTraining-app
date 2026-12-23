import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/lib/dates";
import {
  acceptedText,
  acceptProposal,
  ProposalError,
  setProposalStatus,
} from "@/lib/coach/proposals";

/** Accepte ou refuse un plan ou une adaptation proposés dans le chat (US-27, US-28). */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const messageId = body?.messageId;
  if (typeof messageId !== "string" || !["accept", "refuse"].includes(body?.action)) {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }
  if (body.action === "refuse") {
    const done = await setProposalStatus(supabase, messageId, "refused");
    return done
      ? NextResponse.json({ success: true })
      : NextResponse.json({ error: "Cette proposition a déjà été traitée." }, { status: 409 });
  }
  try {
    const result = await acceptProposal(supabase, messageId, todayIn(body.timezone));
    return NextResponse.json({ success: true, ...result, message: acceptedText(result) });
  } catch (error) {
    if (error instanceof ProposalError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Proposition : erreur inattendue", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
