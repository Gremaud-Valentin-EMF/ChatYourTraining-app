"use client";

import { useState, useEffect, useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  Card,
  Button,
  Badge,
  Input,
  Select,
  Modal,
  DeleteConfirmationModal,
  Spinner,
} from "@/components/ui";
import { Plus, Target, Trash, Edit2, Calendar } from "lucide-react";
import { cn, daysUntil, toLocalDateString } from "@/lib/utils";
import { validateObjective } from "@/lib/objectives";
import { isMvpSport } from "@/lib/calculations/manual-activity";

interface Objective {
  id: string;
  name: string;
  event_date: string | null;
  event_type: string | null;
  priority: "A" | "B" | "C";
  target_time: string | null;
  notes: string | null;
  sport_id: string | null;
  family: string | null;
  target_date: string | null;
  created_at: string;
}

interface AnalysisAlert {
  level: "critical" | "warning" | "info";
  message: string;
}

const EVENT_SUGGESTIONS = [
  "5 km",
  "10 km",
  "Semi-marathon",
  "Marathon",
  "Ultra-trail / Trail",
  "Cyclosportive",
  "Gran Fondo",
  "Gravel event",
  "Course sur route",
  "Enduro",
  "Marathon VTT",
  "Trek multi-jours",
  "Course de ski de fond",
];

const priorityColors: Record<string, string> = {
  A: "bg-accent/20 text-accent border border-accent/40",
  B: "bg-secondary/20 text-secondary border border-secondary/40",
  C: "bg-dark-200 text-muted border border-dark-300",
};

const priorityOptions = [
  { value: "A", label: "A — Principal" },
  { value: "B", label: "B — Secondaire" },
  { value: "C", label: "C — Informatif" },
];

function getCountdown(eventDate: string): string {
  const diffDays = daysUntil(eventDate);
  if (diffDays < 0) return "Passé";
  if (diffDays === 0) return "Aujourd'hui";
  if (diffDays === 1) return "Demain";
  return `J-${diffDays}`;
}

function formatDate(dateStr: string) {
  try {
    return new Date(`${dateStr}T00:00:00`).toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
}

const getDefaultForm = () => ({
  name: "",
  sport_id: "",
  event_type: "",
  event_date: "",
  priority: "B" as "A" | "B" | "C",
  target_time: "",
  notes: "",
});

export default function ObjectivesPage() {
  const supabase = createClient();
  const [objectives, setObjectives] = useState<Objective[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(getDefaultForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<AnalysisAlert[]>([]);
  const [sports, setSports] = useState<{ id: string; name: string; name_fr: string }[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);

  useEffect(() => {
    loadObjectives();
    supabase
      .from("sports")
      .select("id, name, name_fr")
      .order("name_fr")
      .then(({ data }) => setSports((data ?? []).filter((s) => isMvpSport(s.name))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Vérifie la compatibilité des objectifs entre eux (récupération, volume). */
  const analyze = async () => {
    setAlerts([]);
    try {
      const response = await fetch("/api/objectives/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ saved: true }),
      });
      if (!response.ok) return;
      const data = await response.json();
      setAlerts(data.alerts ?? []);
    } catch {
      // L'objectif est enregistré ; l'analyse n'est qu'un complément.
    }
  };

  const loadObjectives = async () => {
    setIsLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data } = await supabase
        .from("objectives")
        .select("*")
        .eq("user_id", user.id)
        .order("event_date", { ascending: true });

      if (data) {
        setObjectives(data);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const sortedObjectives = useMemo(() => {
    const now = toLocalDateString(new Date());
    return [...objectives].sort((a, b) => {
      const aDate = a.event_date ?? a.target_date;
      const bDate = b.event_date ?? b.target_date;
      if (!aDate && !bDate) return 0;
      if (!aDate) return 1;
      if (!bDate) return -1;
      const aFuture = aDate >= now;
      const bFuture = bDate >= now;
      if (aFuture && !bFuture) return -1;
      if (!aFuture && bFuture) return 1;
      return aDate.localeCompare(bDate);
    });
  }, [objectives]);

  const stats = useMemo(() => {
    const now = toLocalDateString(new Date());
    const active = objectives.filter((o) => o.event_date && o.event_date >= now);
    const next = active.length > 0
      ? active.reduce((closest, o) => (o.event_date! < closest.event_date! ? o : closest))
      : null;
    return { activeCount: active.length, next };
  }, [objectives]);

  const handleOpenCreate = () => {
    setEditingId(null);
    setForm(getDefaultForm());
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (obj: Objective) => {
    setEditingId(obj.id);
    setFormError(null);
    setForm({
      name: obj.name,
      sport_id: obj.sport_id || "",
      event_type: obj.event_type || "",
      event_date: obj.event_date || obj.target_date || "",
      priority: obj.priority,
      target_time: obj.target_time || "",
      notes: obj.notes || "",
    });
    setIsModalOpen(true);
  };

  const handleSave = async () => {
    const original = objectives.find((o) => o.id === editingId);
    const invalid = validateObjective(
      form,
      objectives.filter((o) => o.id !== editingId),
      toLocalDateString(new Date())
    );
    // Un objectif passé reste modifiable tant que sa date ne change pas.
    const keepsDate = original && original.event_date === form.event_date;
    if (invalid && !(keepsDate && original.priority === form.priority)) {
      setFormError(invalid);
      return;
    }
    setIsSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const payload = {
        name: form.name,
        sport_id: form.sport_id || null,
        event_type: form.event_type,
        event_date: form.event_date,
        priority: form.priority,
        target_time: form.target_time || null,
        notes: form.notes || null,
      };

      const { error } = editingId
        ? await supabase
          .from("objectives")
          .update(payload)
          .eq("id", editingId)
          .eq("user_id", user.id)
        : await supabase.from("objectives").insert({ ...payload, user_id: user.id });
      if (error) {
        setFormError("L'objectif n'a pas pu être enregistré. Réessayez.");
        return;
      }

      setIsModalOpen(false);
      await loadObjectives();
      analyze();
    } catch (error) {
      console.error("Error saving objective:", error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setIsDeletingId(deleteTarget.id);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      await supabase
        .from("objectives")
        .delete()
        .eq("id", deleteTarget.id)
        .eq("user_id", user.id);

      setDeleteTarget(null);
      await loadObjectives();
    } catch (error) {
      console.error("Error deleting objective:", error);
    } finally {
      setIsDeletingId(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h1 className="text-2xl font-bold mb-1">Objectifs</h1>
          <p className="text-muted">
            Gérez vos objectifs sportifs et suivez votre progression
          </p>
        </div>
        <Button
          variant="primary"
          leftIcon={<Plus className="h-4 w-4" />}
          onClick={handleOpenCreate}
        >
          Ajouter un objectif
        </Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card padding="sm" className="flex items-center gap-4">
          <div className="h-10 w-10 bg-accent/20 rounded-xl flex items-center justify-center">
            <Target className="h-5 w-5 text-accent" />
          </div>
          <div>
            <p className="text-xs text-muted uppercase">Objectifs actifs</p>
            <p className="text-xl font-bold">{stats.activeCount}</p>
          </div>
        </Card>

        <Card padding="sm" className="flex items-center gap-4">
          <div className="h-10 w-10 bg-secondary/20 rounded-xl flex items-center justify-center">
            <Calendar className="h-5 w-5 text-secondary" />
          </div>
          <div>
            <p className="text-xs text-muted uppercase">Prochain objectif</p>
            {stats.next ? (
              <div className="flex items-center gap-2">
                <p className="text-sm font-bold truncate">{stats.next.name}</p>
                {stats.next.event_date && <Badge variant="outline" size="sm">{getCountdown(stats.next.event_date)}</Badge>}
              </div>
            ) : (
              <p className="text-sm text-muted">Aucun objectif</p>
            )}
          </div>
        </Card>
      </div>

      {alerts.map((alert) => (
        <div
          key={alert.message}
          role="status"
          className={cn(
            "rounded-xl border p-4 text-sm",
            alert.level === "critical"
              ? "border-error/40 bg-error/10 text-error"
              : alert.level === "warning"
              ? "border-warning/40 bg-warning/10 text-warning"
              : "border-dark-200 bg-dark-100 text-muted"
          )}
        >
          {alert.message}
        </div>
      ))}

      {/* Objectives List */}
      {stats.activeCount === 0 && sortedObjectives.every((o) => o.event_date) && (
        <Card className="text-center py-12">
          <Target className="h-12 w-12 text-muted mx-auto mb-4" />
          <h3 className="font-semibold mb-2">Aucun objectif défini</h3>
          <p className="text-sm text-muted mb-4">
            Créez votre premier objectif pour que le coach puisse adapter votre
            entraînement
          </p>
          <Button variant="primary" onClick={handleOpenCreate}>
            Créer mon premier objectif
          </Button>
        </Card>
      )}
      {sortedObjectives.length > 0 && (
        <div className="space-y-3">
          {sortedObjectives.map((obj) => {
            const countdown = obj.event_date ? getCountdown(obj.event_date) : null;
            const isPast = countdown === "Passé";
            return (
              <Card
                key={obj.id}
                className={cn(isPast && "opacity-60")}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold">{obj.name}</h3>
                      <span
                        className={cn(
                          "text-xs font-semibold px-2 py-0.5 rounded-full",
                          priorityColors[obj.priority]
                        )}
                      >
                        {obj.priority}
                      </span>
                      {countdown && <Badge variant="outline" size="sm">{countdown}</Badge>}
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-sm text-muted">
                      {obj.sport_id && (
                        <span>
                          {sports.find((s) => s.id === obj.sport_id)?.name_fr ?? ""} •
                        </span>
                      )}
                      {obj.event_type && <span>{obj.event_type}</span>}
                      {obj.event_type && obj.event_date && <span>•</span>}
                      {obj.event_date && <span>{formatDate(obj.event_date)}</span>}
                      {obj.target_time && (
                        <>
                          <span>•</span>
                          <span>Cible : {obj.target_time}</span>
                        </>
                      )}
                    </div>
                    {obj.notes && (
                      <p className="text-xs text-muted mt-1">{obj.notes}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleOpenEdit(obj)}
                      aria-label="Modifier"
                    >
                      <Edit2 className="h-5 w-5 text-foreground/70 hover:text-accent transition-colors" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setDeleteTarget({ id: obj.id, name: obj.name })}
                      aria-label="Supprimer"
                      isLoading={isDeletingId === obj.id}
                    >
                      <Trash className="h-5 w-5 text-foreground/70 hover:text-error transition-colors" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingId ? "Modifier l'objectif" : "Nouvel objectif"}
        size="lg"
      >
        <div className="space-y-4">
          <Input
            label="Nom de l'objectif"
            placeholder="Ex: Semi-marathon de Lyon"
            value={form.name}
            onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
          />
          <Select
            label="Sport"
            value={form.sport_id}
            onChange={(value) => setForm((prev) => ({ ...prev, sport_id: value }))}
            placeholder="Choisissez un sport"
            options={sports.map((s) => ({ value: s.id, label: s.name_fr }))}
          />
          <datalist id="event-types">
            {EVENT_SUGGESTIONS.map((e) => (
              <option key={e} value={e} />
            ))}
          </datalist>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Type d'événement"
              list="event-types"
              placeholder="Semi-marathon, 10km, Triathlon..."
              value={form.event_type}
              onChange={(e) => setForm((prev) => ({ ...prev, event_type: e.target.value }))}
            />
            <Input
              label="Date"
              type="date"
              value={form.event_date}
              onChange={(e) => setForm((prev) => ({ ...prev, event_date: e.target.value }))}
            />
          </div>
          <Select
            label="Priorité"
            value={form.priority}
            onChange={(value) => setForm((prev) => ({ ...prev, priority: value as "A" | "B" | "C" }))}
            options={priorityOptions}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Temps cible (optionnel)"
              placeholder="Ex: 1h45"
              value={form.target_time}
              onChange={(e) => setForm((prev) => ({ ...prev, target_time: e.target.value }))}
            />
          </div>
          <Input
            label="Description (optionnel)"
            placeholder="Stratégie, contraintes, objectifs intermédiaires..."
            value={form.notes}
            onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
          />

          {formError && (
            <p role="alert" className="text-sm text-error">
              {formError}
            </p>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="ghost" onClick={() => setIsModalOpen(false)}>
              Annuler
            </Button>
            <Button
              variant="primary"
              onClick={handleSave}
              isLoading={isSaving}
              disabled={
                !form.name || !form.event_date || !form.event_type || !form.sport_id
              }
            >
              {editingId ? "Mettre à jour" : "Créer"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation */}
      <DeleteConfirmationModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        isLoading={Boolean(isDeletingId)}
        description={
          deleteTarget
            ? `Supprimer l'objectif "${deleteTarget.name}" est irrémédiable.`
            : undefined
        }
      />
    </div>
  );
}
