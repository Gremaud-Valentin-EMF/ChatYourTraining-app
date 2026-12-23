"use client";

import { useCallback, useEffect, useState } from "react";
import { Brain, Pencil, Trash2 } from "lucide-react";
import { Badge, Button, Card, Input, Select } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import type { CoachMemory, CoachMemoryCategory } from "@/types/database";

const CATEGORIES: { value: CoachMemoryCategory; label: string }[] = [
  { value: "injury", label: "Blessure ou gêne" },
  { value: "equipment", label: "Matériel" },
  { value: "constraint", label: "Contrainte" },
  { value: "preference", label: "Préférence" },
  { value: "other", label: "Autre" },
];
const EMPTY = { id: "", category: "equipment" as CoachMemoryCategory, content: "" };

/** Ce que le coach retient d'une conversation à l'autre : visible et modifiable. */
export function CoachMemories() {
  const [supabase] = useState(() => createClient());
  const [items, setItems] = useState<CoachMemory[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("coach_memories")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) setError("La mémoire du coach n'a pas pu être chargée.");
    else setItems(data ?? []);
  }, [supabase]);
  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    const content = form.content.trim();
    if (!content) return;
    setError(null);
    const { data } = await supabase.auth.getUser();
    if (!data.user) return;
    const row = { category: form.category, content };
    const { error } = form.id
      ? await supabase
          .from("coach_memories")
          .update({ ...row, updated_at: new Date().toISOString() })
          .eq("id", form.id)
      : await supabase.from("coach_memories").insert({ ...row, user_id: data.user.id });
    if (error) return setError("L'enregistrement a échoué. Réessaie.");
    setForm(EMPTY);
    load();
  };

  const remove = async (id: string) => {
    setError(null);
    const { error } = await supabase.from("coach_memories").delete().eq("id", id);
    if (error) return setError("La suppression a échoué. Réessaie.");
    if (form.id === id) setForm(EMPTY);
    setItems((prev) => prev.filter((m) => m.id !== id));
  };

  return (
    <Card>
      <div className="mb-2 flex items-center gap-2">
        <Brain className="h-5 w-5 text-accent" />
        <h3 className="font-semibold">Ce que le coach retient</h3>
      </div>
      <p className="mb-4 text-sm text-muted">
        Blessures, matériel, contraintes et préférences pris en compte dans chaque conseil.
      </p>
      {items.length === 0 && !error && (
        <p className="mb-4 text-sm text-muted">Rien pour le moment.</p>
      )}
      <ul className="mb-4 space-y-2">
        {items.map((m) => (
          <li key={m.id} className="flex items-start gap-3 rounded-xl bg-dark-100 p-3 text-sm">
            <div className="min-w-0 flex-1">
              <Badge variant="outline" size="sm">
                {CATEGORIES.find((c) => c.value === m.category)?.label}
              </Badge>
              <p className="mt-1 break-words">{m.content}</p>
              {m.review_at && (
                <p className="text-xs text-muted">
                  Le coach en reparlera à partir du{" "}
                  {new Date(`${m.review_at}T00:00:00`).toLocaleDateString("fr-FR")}
                </p>
              )}
            </div>
            <button
              type="button"
              aria-label={`Modifier : ${m.content}`}
              className="p-1 text-muted hover:text-foreground"
              onClick={() => setForm({ id: m.id, category: m.category, content: m.content })}
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={`Supprimer : ${m.content}`}
              className="p-1 text-muted hover:text-error"
              onClick={() => remove(m.id)}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[180px_1fr_auto] sm:items-end">
        <Select
          label="Catégorie"
          value={form.category}
          onChange={(value) =>
            setForm((f) => ({ ...f, category: value as CoachMemoryCategory }))
          }
          options={CATEGORIES}
        />
        <Input
          label="Information"
          value={form.content}
          maxLength={300}
          placeholder="Ex. : j'ai un home trainer connecté"
          onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
        />
        <div className="flex gap-2">
          <Button variant="secondary" onClick={save} disabled={!form.content.trim()}>
            {form.id ? "Enregistrer" : "Ajouter"}
          </Button>
          {form.id && (
            <Button variant="ghost" onClick={() => setForm(EMPTY)}>
              Annuler
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-error">
          {error}
        </p>
      )}
    </Card>
  );
}
