"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AdminCard,
  AdminPageHeader,
  ErrorBlock,
  LoadingBlock,
} from "@/components/admin/admin-ui";
import { adminRequest, AdminApiError } from "@/lib/admin-client";
import type { ContentEntry } from "@/lib/admin-types";
import { formatDateTime } from "@/lib/admin-format";

const CONTENT_KEYS = [
  {
    key: "home.hero",
    label: "Главная: первый экран",
    hint: "Заголовок, подзаголовок и подписи кнопок.",
  },
  { key: "home.about", label: "Главная: о кабинете", hint: "Заголовок и текст блока." },
  { key: "contacts", label: "Контакты", hint: "Адрес, телефоны, email и часы работы." },
] as const;

type Key = (typeof CONTENT_KEYS)[number]["key"];

type LoadedEntry = {
  value: Record<string, unknown>;
  updated_at: string | null;
};

type Loaded = Record<Key, LoadedEntry>;

const EMPTY_ENTRIES = Object.fromEntries(
  CONTENT_KEYS.map((item) => [item.key, { value: {}, updated_at: null }]),
) as Loaded;

const EMPTY_TEXTS = Object.fromEntries(
  CONTENT_KEYS.map((item) => [item.key, JSON.stringify({}, null, 2)]),
) as Record<Key, string>;

export function ContentClient() {
  const [entries, setEntries] = useState<Loaded>(EMPTY_ENTRIES);
  const [texts, setTexts] = useState<Record<Key, string>>(EMPTY_TEXTS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [notices, setNotices] = useState<Partial<Record<Key, string>>>({});
  const [savingKey, setSavingKey] = useState<Key | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");

    Promise.all(
      CONTENT_KEYS.map(async (item) => {
        try {
          const loaded = await adminRequest<ContentEntry>(
            `/api/admin/content/${encodeURIComponent(item.key)}`,
          );
          return { key: item.key, value: loaded.value ?? {}, updated_at: loaded.updated_at };
        } catch (caught) {
          if (caught instanceof AdminApiError && caught.status === 404) {
            return { key: item.key, value: {}, updated_at: null };
          }
          throw caught;
        }
      }),
    )
      .then((loaded) => {
        if (cancelled) return;
        const nextEntries = { ...EMPTY_ENTRIES };
        const nextTexts = { ...EMPTY_TEXTS };
        for (const item of loaded) {
          nextEntries[item.key] = { value: item.value, updated_at: item.updated_at };
          nextTexts[item.key] = JSON.stringify(item.value, null, 2);
        }
        setEntries(nextEntries);
        setTexts(nextTexts);
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setLoadError(
            caught instanceof AdminApiError ? caught.message : "Не удалось загрузить контент.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);

  async function save(key: Key) {
    setErrors((value) => ({ ...value, [key]: undefined }));
    setNotices((value) => ({ ...value, [key]: undefined }));

    let parsed: unknown;
    try {
      parsed = JSON.parse(texts[key]);
    } catch {
      setErrors((value) => ({ ...value, [key]: "Некорректный JSON. Проверьте скобки и кавычки." }));
      return;
    }

    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      setErrors((value) => ({ ...value, [key]: "Корневое значение должно быть объектом JSON." }));
      return;
    }

    setSavingKey(key);
    try {
      const updated = await adminRequest<ContentEntry>(
        `/api/admin/content/${encodeURIComponent(key)}`,
        { method: "PUT", body: JSON.stringify({ value: parsed }) },
      );
      setEntries((value) => ({
        ...value,
        [key]: { value: updated.value, updated_at: updated.updated_at },
      }));
      setTexts((value) => ({ ...value, [key]: JSON.stringify(updated.value, null, 2) }));
      setNotices((value) => ({ ...value, [key]: "Сохранено." }));
    } catch (caught) {
      setErrors((value) => ({
        ...value,
        [key]: caught instanceof AdminApiError ? caught.message : "Не удалось сохранить.",
      }));
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <>
      <AdminPageHeader
        title="Контент"
        description="Ключевые блоки сайта в виде JSON. Сохранение сразу обновляет данные, которые читает публичная часть."
        actions={
          <button type="button" className="admin-btn admin-btn--secondary" onClick={reload}>
            Обновить
          </button>
        }
      />

      {loadError ? <ErrorBlock message={loadError} onRetry={reload} /> : null}
      {loading ? <LoadingBlock label="Загружаем контент…" /> : null}

      {!loading ? (
        <div className="grid gap-4">
          {CONTENT_KEYS.map((item) => (
            <AdminCard key={item.key}>
              <div className="admin-card__head">
                <div>
                  <h2 className="admin-card__title">{item.label}</h2>
                  <p className="admin-help mt-1">
                    <span className="admin-code">{item.key}</span> · {item.hint}
                  </p>
                </div>
                {entries[item.key].updated_at ? (
                  <span className="text-xs text-muted">
                    обновлено {formatDateTime(entries[item.key].updated_at as string)}
                  </span>
                ) : (
                  <span className="admin-badge admin-badge--neutral">ещё не сохранено</span>
                )}
              </div>

              <label className="admin-label" htmlFor={`content-${item.key}`}>
                JSON
              </label>
              <textarea
                id={`content-${item.key}`}
                className="admin-textarea"
                spellCheck={false}
                value={texts[item.key]}
                onChange={(event) => {
                  const next = event.target.value;
                  setTexts((value) => ({ ...value, [item.key]: next }));
                  setNotices((value) => ({ ...value, [item.key]: undefined }));
                }}
              />

              {errors[item.key] ? <p className="admin-error mt-2">{errors[item.key]}</p> : null}
              {notices[item.key] ? <p className="admin-success mt-2">{notices[item.key]}</p> : null}

              <div className="admin-actions mt-3">
                <button
                  type="button"
                  className="admin-btn admin-btn--primary"
                  disabled={savingKey === item.key}
                  onClick={() => save(item.key)}
                >
                  {savingKey === item.key ? "Сохраняем…" : "Сохранить"}
                </button>
                <button
                  type="button"
                  className="admin-btn admin-btn--secondary"
                  onClick={() => {
                    setTexts((value) => ({
                      ...value,
                      [item.key]: JSON.stringify(entries[item.key].value, null, 2),
                    }));
                    setErrors((value) => ({ ...value, [item.key]: undefined }));
                  }}
                >
                  Сбросить
                </button>
              </div>
            </AdminCard>
          ))}
        </div>
      ) : null}
    </>
  );
}
