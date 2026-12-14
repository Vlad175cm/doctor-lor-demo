"use client";

import { useState } from "react";
import { ArrowRight } from "@/components/icons";

export function GateForm() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);

    try {
      const response = await fetch("/api/gate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      if (response.ok) {
        window.location.replace("/");
        return;
      }

      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error || "Неверный пароль");
    } catch {
      setError("Не удалось подключиться. Попробуйте ещё раз.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="mt-7" onSubmit={onSubmit} noValidate>
      <label htmlFor="gate-password" className="text-sm font-semibold text-ink">
        Пароль
      </label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input
          id="gate-password"
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="go"
          autoFocus
          required
          value={password}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "gate-error" : "gate-hint"}
          onChange={(event) => {
            setPassword(event.target.value);
            if (error) {
              setError("");
            }
          }}
          className="h-12 w-full rounded-2xl border border-line bg-bg/70 px-4 text-base text-ink outline-none transition focus:border-brand focus:bg-card"
          placeholder="Введите пароль"
        />
        <button type="submit" className="btn btn-primary shrink-0" disabled={pending}>
          {pending ? "Проверяем…" : "Войти"}
          {pending ? null : <ArrowRight className="h-4 w-4" />}
        </button>
      </div>

      {error ? (
        <p id="gate-error" role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {error}
        </p>
      ) : (
        <p id="gate-hint" className="mt-3 text-xs leading-relaxed text-muted">
          Пароль выдаётся для доступа к сайту. Он не публикуется в репозитории.
        </p>
      )}
    </form>
  );
}
