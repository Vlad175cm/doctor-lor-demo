"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight } from "@/components/icons";

export function AdminLoginForm({ basePath }: { basePath: string }) {
  const [username, setUsername] = useState("lyzlov");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);

    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      if (response.ok) {
        window.location.replace(basePath || "/");
        return;
      }

      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (response.status === 429) {
        setError(data?.error || "Слишком много попыток. Попробуйте позже.");
      } else if (response.status === 401) {
        setError("Неверный логин или пароль");
      } else {
        setError(data?.error || "Не удалось войти. Попробуйте позже.");
      }
    } catch {
      setError("Не удалось связаться с сервером. Попробуйте ещё раз.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="mt-7 grid gap-4" onSubmit={onSubmit} noValidate>
      <div>
        <label htmlFor="admin-username" className="text-sm font-semibold text-ink">
          Логин
        </label>
        <input
          id="admin-username"
          name="username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={username}
          onChange={(event) => {
            setUsername(event.target.value);
            if (error) setError("");
          }}
          className="mt-2 h-12 w-full rounded-2xl border border-line bg-bg/70 px-4 text-base text-ink outline-none transition focus:border-brand focus:bg-card"
        />
      </div>

      <div>
        <label htmlFor="admin-password" className="text-sm font-semibold text-ink">
          Пароль
        </label>
        <input
          id="admin-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "admin-login-error" : undefined}
          onChange={(event) => {
            setPassword(event.target.value);
            if (error) setError("");
          }}
          className="mt-2 h-12 w-full rounded-2xl border border-line bg-bg/70 px-4 text-base text-ink outline-none transition focus:border-brand focus:bg-card"
        />
      </div>

      {error ? (
        <p
          id="admin-login-error"
          role="alert"
          className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700"
        >
          {error}
        </p>
      ) : null}

      <button type="submit" className="btn btn-primary mt-1 w-full" disabled={pending}>
        {pending ? "Проверяем…" : "Войти"}
        {pending ? null : <ArrowRight className="h-4 w-4" />}
      </button>

      <Link href="/" className="text-center text-sm font-medium text-brand hover:underline">
        На сайт
      </Link>
    </form>
  );
}
