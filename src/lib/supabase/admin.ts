import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

/**
 * Client service-role : contourne RLS. À n'importer que depuis du code serveur,
 * et uniquement pour les tables sans propriétaire (cache météo, tentatives de
 * connexion). Renvoie null si la clé n'est pas configurée.
 */
export function createAdminClient(): SupabaseClient<Database> | null {
  if (typeof window !== "undefined") {
    throw new Error("createAdminClient est réservé au serveur");
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
