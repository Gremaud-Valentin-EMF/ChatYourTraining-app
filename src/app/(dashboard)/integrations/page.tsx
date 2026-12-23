"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, HelpCircle, Link2Off, RefreshCw, Watch } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Modal,
  Spinner,
  Toast,
  Toggle,
  type ToastData,
} from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import {
  GarminSyncRequestError,
  runGarminSync,
  type SyncProgress,
} from "@/lib/integrations/garmin/browser-sync";
import type { Json } from "@/types/database";

interface GarminIntegration {
  id: string;
  is_active: boolean;
  last_sync_at: string | null;
  sync_config: Json | null;
}

type ConfigKey = "activities" | "health";

const asObject = (config: Json | null) =>
  config && typeof config === "object" && !Array.isArray(config) ? config : {};

function formatLastSync(value: string | null) {
  if (!value) return "Jamais";
  return new Date(value).toLocaleString("fr-FR", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function IntegrationsPage() {
  const [supabase] = useState(createClient);
  const [garmin, setGarmin] = useState<GarminIntegration | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [token, setToken] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [showDisconnect, setShowDisconnect] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);

  const load = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const { data, error } = await supabase
        .from("integrations")
        .select("id, is_active, last_sync_at, sync_config")
        .eq("user_id", user.id)
        .eq("provider", "garmin")
        .maybeSingle();
      setLoadError(Boolean(error));
      if (!error) setGarmin(data);
    }
    setIsLoading(false);
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    setProgress(null);
    try {
      const result = await runGarminSync(setProgress);
      setNeedsReconnect(false);
      setToast({
        type: "success",
        message: `Synchronisation terminée : ${result.synced} activité${result.synced > 1 ? "s" : ""} importée${result.synced > 1 ? "s" : ""}, ${result.healthDays} jour${result.healthDays > 1 ? "s" : ""} de santé à jour`,
      });
    } catch (error) {
      if (error instanceof GarminSyncRequestError && error.needsReconnect) {
        setNeedsReconnect(true);
      }
      setToast({
        type: "error",
        message:
          error instanceof GarminSyncRequestError
            ? error.message
            : "Garmin indisponible, les données peuvent ne pas être à jour",
      });
    } finally {
      setIsSyncing(false);
      setProgress(null);
      await load();
    }
  };

  const handleConnect = async (event: React.FormEvent) => {
    event.preventDefault();
    setConnectError(null);
    setIsConnecting(true);
    try {
      const response = await fetch("/api/garmin/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setConnectError(data.error ?? "La connexion a échoué. Réessaie dans un instant.");
        return;
      }
      setToken("");
      setNeedsReconnect(false);
      await load();
      if (data.verified) handleSync();
      else setToast({ type: "info", message: data.message });
    } catch {
      setConnectError("La connexion a échoué. Vérifie ta connexion internet.");
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setIsDisconnecting(true);
    try {
      const response = await fetch("/api/garmin/connect", { method: "DELETE" });
      if (!response.ok) throw new Error();
      setGarmin(null);
      setNeedsReconnect(false);
      setToast({ type: "success", message: "Garmin déconnecté" });
    } catch {
      setToast({
        type: "error",
        message: "La déconnexion a échoué. Réessaie dans un instant.",
      });
    } finally {
      setIsDisconnecting(false);
      setShowDisconnect(false);
    }
  };

  const setConfig = async (key: ConfigKey, value: boolean) => {
    if (!garmin) return;
    const previous = garmin;
    const sync_config = { ...asObject(garmin.sync_config), [key]: value };
    setGarmin({ ...garmin, sync_config });
    const { error } = await supabase
      .from("integrations")
      .update({ sync_config })
      .eq("id", garmin.id);
    if (error) {
      setGarmin(previous);
      setToast({ type: "error", message: "Le réglage n'a pas été enregistré." });
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  const connected = Boolean(garmin?.is_active);
  const config = asObject(garmin?.sync_config ?? null);
  const showForm = !connected || needsReconnect;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="mb-2 text-2xl font-bold">Intégrations</h1>
        <p className="text-muted">
          Garmin fournit tes activités et tes données de santé.
        </p>
      </div>

      {loadError && (
        <p className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm text-error">
          Impossible de lire l&apos;état de la connexion. Recharge la page.
        </p>
      )}

      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/20">
              <Watch className="h-6 w-6 text-accent" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-semibold">Garmin</h2>
                <Badge
                  variant={needsReconnect ? "warning" : connected ? "success" : "outline"}
                  size="sm"
                >
                  {needsReconnect ? "À reconnecter" : connected ? "Connecté" : "Non connecté"}
                </Badge>
              </div>
              {connected && (
                <p className="text-sm text-muted">
                  Dernière synchronisation : {formatLastSync(garmin?.last_sync_at ?? null)}
                </p>
              )}
            </div>
          </div>

          {connected && (
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={handleSync}
                isLoading={isSyncing}
                disabled={needsReconnect}
                leftIcon={<RefreshCw className="h-4 w-4" />}
              >
                Synchroniser
              </Button>
              <Button
                variant="ghost"
                onClick={() => setShowDisconnect(true)}
                disabled={isSyncing}
                leftIcon={<Link2Off className="h-4 w-4" />}
              >
                Déconnecter
              </Button>
            </div>
          )}
        </div>

        {isSyncing && (
          <p className="mt-4 text-sm text-muted" role="status" aria-live="polite">
            {progress
              ? `${progress.synced} activités importées, ${progress.healthDays} jours de santé. Encore ${progress.remaining} éléments…`
              : "Lecture de tes données Garmin… La première synchronisation peut durer plusieurs minutes, garde cette page ouverte."}
          </p>
        )}

        {connected && (
          <div className="mt-6 space-y-4 border-t border-dark-200 pt-6">
            {(
              [
                ["activities", "Activités", "Séances, courbes et charge d'entraînement"],
                ["health", "Santé", "Sommeil, VFC, FC repos, Body Battery et stress"],
              ] as const
            ).map(([key, label, description]) => (
              <div key={key} className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium">{label}</p>
                  <p className="text-xs text-muted">{description}</p>
                </div>
                <Toggle
                  id={`garmin-${key}`}
                  aria-label={`Synchroniser : ${label}`}
                  checked={config[key] !== false}
                  disabled={isSyncing}
                  onChange={(event) => setConfig(key, event.target.checked)}
                />
              </div>
            ))}
          </div>
        )}
      </Card>

      {showForm && (
        <Card>
          <h2 className="mb-2 font-semibold">
            {needsReconnect ? "Reconnecter Garmin" : "Connecter Garmin"}
          </h2>
          <p className="mb-4 text-sm text-muted">
            La connexion se fait sur ton ordinateur : ton mot de passe Garmin
            n&apos;est jamais transmis à l&apos;application.
          </p>
          <ol className="mb-6 list-decimal space-y-3 pl-5 text-sm">
            <li>
              Prépare le script une seule fois, dans le dossier du projet :
              <pre className="mt-2 overflow-x-auto rounded-xl bg-dark-100 p-3 text-xs">
                {"python3 -m venv .venv-garmin\n.venv-garmin/bin/pip install \"garminconnect==0.3.22\""}
              </pre>
            </li>
            <li>
              Lance la connexion :
              <pre className="mt-2 overflow-x-auto rounded-xl bg-dark-100 p-3 text-xs">
                .venv-garmin/bin/python scripts/garmin-login.py
              </pre>
            </li>
            <li>Colle ici le jeton que le script a copié.</li>
          </ol>
          <form onSubmit={handleConnect} className="space-y-4">
            <div>
              <label htmlFor="garmin-token" className="mb-2 block text-sm font-medium">
                Jeton Garmin
              </label>
              <textarea
                id="garmin-token"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                rows={4}
                autoComplete="off"
                spellCheck={false}
                placeholder='{"di_token": "…", "di_refresh_token": "…"}'
                className="w-full rounded-xl border border-dark-200 bg-dark-100 p-3 font-mono text-xs focus:border-accent focus:outline-none"
              />
              {connectError && (
                <p className="mt-2 text-sm text-error" role="alert">
                  {connectError}
                </p>
              )}
            </div>
            <Button type="submit" isLoading={isConnecting} disabled={!token.trim()}>
              Connecter
            </Button>
          </form>
        </Card>
      )}

      <Card>
        <div className="flex items-start gap-3 text-sm text-muted">
          <HelpCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="space-y-2">
            <p>
              Cet accès personnel n&apos;est pas une API officielle de Garmin : il peut
              cesser de fonctionner sans préavis. Tes données déjà importées restent
              disponibles.
            </p>
            <p>
              Certaines mesures dépendent de ta montre. Sans Training Readiness, le score
              de récupération utilise ton Body Battery.
            </p>
          </div>
        </div>
      </Card>

      <Modal
        isOpen={showDisconnect}
        onClose={() => setShowDisconnect(false)}
        title="Déconnecter Garmin ?"
        size="sm"
      >
        <p className="mb-3 text-sm text-muted">
          Les jetons d&apos;accès seront supprimés et la synchronisation s&apos;arrêtera.
        </p>
        <p className="mb-6 flex items-start gap-2 text-sm">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          Tes activités et mesures déjà importées sont conservées.
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="ghost" size="sm" onClick={() => setShowDisconnect(false)}>
            Annuler
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={handleDisconnect}
            isLoading={isDisconnecting}
          >
            Déconnecter
          </Button>
        </div>
      </Modal>

      <Toast toast={toast} onClose={() => setToast(null)} duration={6000} />
    </div>
  );
}
