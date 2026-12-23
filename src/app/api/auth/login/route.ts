import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Connexion avec blocage côté serveur (US-02) : 5 échecs → 15 minutes.
 * L'e-mail n'est stocké que sous forme d'empreinte.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || !password) {
    return NextResponse.json({ error: "E-mail ou mot de passe incorrect." }, { status: 400 });
  }

  const admin = createAdminClient();
  const hash = createHash("sha256").update(email).digest("hex");
  const locked = (until: string) =>
    NextResponse.json({ error: "locked", lockedUntil: until }, { status: 423 });

  if (admin) {
    const { data } = await admin
      .from("login_attempts")
      .select("locked_until")
      .eq("email_hash", hash)
      .maybeSingle();
    if (data?.locked_until && Date.parse(data.locked_until) > Date.now()) {
      return locked(data.locked_until);
    }
  } else {
    console.warn("Login: SUPABASE_SERVICE_ROLE_KEY absente, blocage serveur inactif");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) {
    await admin?.from("login_attempts").delete().eq("email_hash", hash);
    return NextResponse.json({ success: true });
  }

  // Une panne ou une limite de Supabase n'est pas une erreur de l'utilisateur.
  if (error.status === undefined || error.status >= 500 || error.status === 429) {
    return NextResponse.json(
      { error: "Connexion momentanément impossible. Réessayez dans un instant." },
      { status: 503 }
    );
  }
  if (error.code === "email_not_confirmed") {
    return NextResponse.json(
      { error: "Confirmez votre adresse e-mail avant de vous connecter." },
      { status: 403 }
    );
  }
  if (admin) {
    const { data: until } = await admin.rpc("register_failed_login", { p_email_hash: hash });
    if (until) return locked(until);
  }
  return NextResponse.json({ error: "E-mail ou mot de passe incorrect." }, { status: 401 });
}
