"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Button, Modal, Slider } from "@/components/ui";

interface MarkDoneModalProps {
  isOpen: boolean;
  title: string;
  onClose: () => void;
  /** `null` : l'athlète n'a pas donné de RPE. */
  onConfirm: (rpe: number | null) => Promise<void>;
}

export function MarkDoneModal({ isOpen, title, onClose, onConfirm }: MarkDoneModalProps) {
  const [rpe, setRpe] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setRpe(0);
      setError(null);
    }
  }, [isOpen]);

  const confirm = async () => {
    setIsSaving(true);
    setError(null);
    try {
      await onConfirm(rpe || null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Une erreur est survenue.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Marquer comme faite" size="sm">
      <p className="mb-4 text-sm text-muted">{title}</p>
      <Slider
        label="RPE — effort ressenti"
        min={0}
        max={10}
        step={1}
        value={rpe}
        valueFormatter={(v) => (v === 0 ? "Non renseigné" : `${v}/10`)}
        onChange={(e) => setRpe(Number(e.target.value))}
      />
      <p className="mt-3 text-xs text-muted">
        Sans RPE, la charge est calculée avec l&apos;effort prévu.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-error">
          {error}
        </p>
      )}
      <div className="mt-6 flex justify-end gap-3">
        <Button variant="ghost" size="sm" onClick={onClose} disabled={isSaving}>
          Annuler
        </Button>
        <Button
          size="sm"
          onClick={confirm}
          isLoading={isSaving}
          leftIcon={<Check className="h-4 w-4" />}
        >
          Valider
        </Button>
      </div>
    </Modal>
  );
}
