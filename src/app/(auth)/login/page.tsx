"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";
import { Mail, Lock } from "lucide-react";

function formatRemaining(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes > 0) return `${minutes} min ${seconds > 0 ? `${seconds} s` : ""}`.trim();
  return `${seconds} s`;
}

export default function LoginPage() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [lockRemaining, setLockRemaining] = useState<number>(0);
  const [resetSuccess, setResetSuccess] = useState(false);

  // Surface the success message after a password reset (redirect from /reset-password).
  // Read from window.location to avoid a Suspense boundary that useSearchParams requires.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("reset") === "success") {
      setResetSuccess(true);
    }
  }, []);

  // Tick countdown when account is locked
  useEffect(() => {
    if (lockRemaining <= 0) return;
    const interval = setInterval(() => {
      setLockRemaining((prev) => {
        const next = prev - 1000;
        if (next <= 0) {
          clearInterval(interval);
          setError(null);
          return 0;
        }
        setError(`Compte temporairement bloqué. Réessayez dans ${formatRemaining(next)}.`);
        return next;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [lockRemaining]);

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 423) {
        const remaining = Math.max(1000, Date.parse(data.lockedUntil) - Date.now());
        setLockRemaining(remaining);
        setError(`Compte temporairement bloqué. Réessayez dans ${formatRemaining(remaining)}.`);
        return;
      }
      if (!response.ok) {
        setError(data.error ?? "Une erreur est survenue. Veuillez réessayer.");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Une erreur est survenue. Veuillez réessayer.");
    } finally {
      setIsLoading(false);
    }
  };

  const isLocked = lockRemaining > 0;

  return (
    <div className="max-w-md mx-auto">
      <div className="text-center mb-8">
        <h2 className="text-2xl font-bold text-foreground mb-2">
          Content de vous revoir !
        </h2>
        <p className="text-muted">
          Connectez-vous pour accéder à votre tableau de bord
        </p>
      </div>

      {resetSuccess && (
        <div className="mb-6 p-3 bg-success/10 border border-success/20 rounded-xl text-success text-sm">
          Votre mot de passe a été réinitialisé. Connectez-vous avec votre
          nouveau mot de passe.
        </div>
      )}

      <form onSubmit={handleEmailLogin} className="space-y-4">
        <Input
          label="Email"
          type="email"
          placeholder="Votre email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            // Le blocage concerne un compte, pas l'appareil.
            setLockRemaining(0);
            setError(null);
          }}
          leftIcon={<Mail className="h-5 w-5" />}
          required
          autoComplete="email"
        />

        <Input
          label="Mot de passe"
          type="password"
          placeholder="Votre mot de passe"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setError(null); }}
          leftIcon={<Lock className="h-5 w-5" />}
          required
          autoComplete="current-password"
        />

        {error && (
          <div className="p-3 bg-error/10 border border-error/20 rounded-xl text-error text-sm">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end">
          <Link
            href="/forgot-password"
            className="text-sm text-accent hover:text-accent-400 transition-[color]"
          >
            Mot de passe oublié ?
          </Link>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="w-full"
          isLoading={isLoading}
          disabled={isLocked || isLoading}
        >
          Se connecter
        </Button>
      </form>

      <p className="mt-8 text-center text-muted">
        Pas encore de compte ?{" "}
        <Link
          href="/register"
          className="text-accent hover:text-accent-400 font-medium transition-[color]"
        >
          Créer un compte
        </Link>
      </p>
    </div>
  );
}
