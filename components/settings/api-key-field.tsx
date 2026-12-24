/**
 * components/settings/api-key-field.tsx — enter, replace or remove one API
 * key. The key is sent to the app once and never comes back: afterwards the
 * field shows only "saved" and the key's last four characters.
 */
"use client";

import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { removeSecret, saveSecret, type SecretStatusView } from "@/lib/client/providers";
import { SECRET_ENV, type SecretName } from "@/lib/providers/catalog";

export function ApiKeyField({
  name,
  label,
  status,
  keyUrl,
  onChanged,
}: {
  name: SecretName;
  /** Whose key, e.g. "xAI". */
  label: string;
  status: SecretStatusView;
  /** Where to create a key. */
  keyUrl: string | null;
  onChanged: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState("");

  const save = useMutation({
    mutationFn: () => saveSecret(name, value.trim()),
    onSuccess: () => {
      setValue("");
      toast.success(`${label} key saved`);
      onChanged();
    },
    onError: (err) => toast.error("Could not save the key", { description: err.message }),
  });
  const remove = useMutation({
    mutationFn: () => removeSecret(name),
    onSuccess: () => {
      toast.success(`${label} key removed`);
      onChanged();
    },
    onError: (err) => toast.error("Could not remove the key", { description: err.message }),
  });

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label} API key</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={status.set ? `Saved (${status.hint ?? "…"}) — paste a new key to replace it` : "Paste your key"}
          className="min-w-48 flex-1 font-mono"
          data-testid={`key-input-${name}`}
        />
        <Button
          variant="outline"
          onClick={() => save.mutate()}
          disabled={value.trim().length < 8 || save.isPending}
          data-testid={`key-save-${name}`}
        >
          {save.isPending ? "Saving…" : "Save key"}
        </Button>
        {status.source === "app" ? (
          <Button variant="ghost" onClick={() => remove.mutate()} disabled={remove.isPending}>
            Remove
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {status.source === "environment"
          ? `Using the key from this computer's ${SECRET_ENV[name]} setting. `
          : status.set
            ? "Saved on this computer only, in a file only you can read. "
            : "Stays on this computer, in a file only you can read. "}
        {keyUrl ? (
          <a href={keyUrl} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-foreground">
            Where do I get a key?
          </a>
        ) : null}
      </p>
    </div>
  );
}
