"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useAccessibility } from "@/components/accessibility-context";
import { Close } from "@/components/icons";

type FontSize = 0 | 1 | 2;

type Settings = {
  font: FontSize;
  contrast: boolean;
  lineSpacing: boolean;
  letterSpacing: boolean;
  hideImages: boolean;
  serif: boolean;
};

const STORAGE_KEY = "doctor-lor-a11y";

const DEFAULT_SETTINGS: Settings = {
  font: 0,
  contrast: false,
  lineSpacing: false,
  letterSpacing: false,
  hideImages: false,
  serif: false,
};

const FONT_CLASSES = ["", "a11y-font-1", "a11y-font-2"] as const;

function readSettings(): Settings {
  if (typeof window === "undefined") {
    return DEFAULT_SETTINGS;
  }

  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}") as Partial<Settings>;
    return {
      font: parsed.font === 1 || parsed.font === 2 ? parsed.font : 0,
      contrast: Boolean(parsed.contrast),
      lineSpacing: Boolean(parsed.lineSpacing),
      letterSpacing: Boolean(parsed.letterSpacing),
      hideImages: Boolean(parsed.hideImages),
      serif: Boolean(parsed.serif),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function applySettings(settings: Settings) {
  const root = document.documentElement;
  for (const className of FONT_CLASSES) {
    if (className) {
      root.classList.remove(className);
    }
  }
  if (settings.font !== 0) {
    root.classList.add(FONT_CLASSES[settings.font]);
  }
  root.classList.toggle("a11y-contrast", settings.contrast);
  root.classList.toggle("a11y-spacing", settings.lineSpacing);
  root.classList.toggle("a11y-letter-spacing", settings.letterSpacing);
  root.classList.toggle("a11y-hide-images", settings.hideImages);
  root.classList.toggle("a11y-serif", settings.serif);
}

let currentSettings: Settings | null = null;
const settingsListeners = new Set<() => void>();

function getSettingsSnapshot(): Settings {
  if (typeof window === "undefined") {
    return DEFAULT_SETTINGS;
  }
  if (!currentSettings) {
    currentSettings = readSettings();
  }
  return currentSettings;
}

function getServerSettingsSnapshot(): Settings {
  return DEFAULT_SETTINGS;
}

function subscribeSettings(listener: () => void) {
  settingsListeners.add(listener);
  return () => settingsListeners.delete(listener);
}

function writeSettings(next: Settings) {
  currentSettings = next;
  applySettings(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable in private mode; the settings still apply for this page.
  }
  for (const listener of settingsListeners) {
    listener();
  }
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-bg/60 px-3.5 py-3">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
      />
      <span>
        <span className="block text-sm font-medium text-ink">{label}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted">{hint}</span>
      </span>
    </label>
  );
}

export function AccessibilityPanel() {
  const { open, trigger, closePanel } = useAccessibility();
  const settings = useSyncExternalStore(
    subscribeSettings,
    getSettingsSnapshot,
    getServerSettingsSnapshot,
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const change = (patch: Partial<Settings>) => {
    writeSettings({ ...getSettingsSnapshot(), ...patch });
  };

  const close = useCallback(() => {
    // The explicit trigger wins because the mobile opener hides before close.
    const target = trigger ?? previousFocusRef.current;
    closePanel();
    if (target) {
      // Let the outside pointerdown/click finish before returning focus.
      window.setTimeout(() => {
        if (target.isConnected && target.getClientRects().length > 0) {
          target.focus();
        }
      }, 0);
    }
  }, [closePanel, trigger]);

  useEffect(() => {
    if (!open) {
      return;
    }

    // Capture the trigger before the panel takes focus and re-apply saved settings.
    previousFocusRef.current =
      trigger ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    applySettings(getSettingsSnapshot());
  }, [open, trigger]);

  useEffect(() => {
    if (!open) {
      return;
    }

    panelRef.current?.querySelector<HTMLElement>("button, input, a[href]")?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) {
        return;
      }
      // Closing from a click outside should still return focus to the trigger.
      close();
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, close]);

  const reset = () => change(DEFAULT_SETTINGS);

  return (
    <div
      ref={panelRef}
        id="accessibility-panel"
        role="dialog"
        aria-modal="false"
        aria-labelledby="accessibility-title"
        hidden={!open}
        className="a11y-panel fixed bottom-4 left-4 right-4 z-50 rounded-3xl border border-line bg-card p-4 shadow-2xl sm:left-auto sm:right-6 sm:w-[380px]"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="accessibility-title" className="text-base font-semibold text-ink">
            Настройки отображения
          </h2>
          <button
            type="button"
            onClick={close}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-bg text-ink"
          >
            <span className="sr-only">Закрыть настройки</span>
            <Close className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid gap-4">
          <fieldset>
            <legend className="text-xs font-semibold uppercase tracking-wide text-muted">Размер шрифта</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {[
                { value: 0 as const, label: "Обычный" },
                { value: 1 as const, label: "Крупный" },
                { value: 2 as const, label: "Очень крупный" },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={settings.font === option.value}
                  onClick={() => change({ font: option.value })}
                  className={`rounded-xl border px-2 py-2 text-xs font-medium leading-tight ${
                    settings.font === option.value
                      ? "border-brand bg-brand/10 text-brand"
                      : "border-line bg-bg/60 text-ink"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="text-xs font-semibold uppercase tracking-wide text-muted">Шрифт</legend>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {[
                { value: false, label: "Без засечек" },
                { value: true, label: "С засечками" },
              ].map((option) => (
                <button
                  key={String(option.value)}
                  type="button"
                  aria-pressed={settings.serif === option.value}
                  onClick={() => change({ serif: option.value })}
                  className={`rounded-xl border px-3 py-2 text-sm font-medium ${
                    settings.serif === option.value
                      ? "border-brand bg-brand/10 text-brand"
                      : "border-line bg-bg/60 text-ink"
                  }`}
                  style={option.value ? { fontFamily: 'Georgia, "Times New Roman", serif' } : undefined}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-2">
            <Toggle
              label="Высокий контраст"
              hint="Тёмный фон, светлый текст и заметные границы."
              checked={settings.contrast}
              onChange={(value) => change({ contrast: value })}
            />
            <Toggle
              label="Увеличенный интервал строк"
              hint="Больше воздуха между строками текста."
              checked={settings.lineSpacing}
              onChange={(value) => change({ lineSpacing: value })}
            />
            <Toggle
              label="Увеличенный интервал букв"
              hint="Расстояние между символами для удобства чтения."
              checked={settings.letterSpacing}
              onChange={(value) => change({ letterSpacing: value })}
            />
            <Toggle
              label="Скрыть изображения"
              hint="Останутся только текст и элементы управления."
              checked={settings.hideImages}
              onChange={(value) => change({ hideImages: value })}
            />
          </div>

          <button type="button" className="btn btn-ghost btn-sm w-full" onClick={reset}>
            Сбросить настройки
          </button>
          <p className="text-center text-[11px] leading-relaxed text-muted">
            Настройки сохраняются в этом браузере.
          </p>
        </div>
      </div>
  );
}
