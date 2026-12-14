"use client";

import { useEffect, useRef, type CSSProperties } from "react";

const TIME_PATTERN = "^([01]\\d|2[0-3]):[0-5]\\d$";

type TimeInputProps = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  id?: string;
  required?: boolean;
  "aria-label"?: string;
  className?: string;
  style?: CSSProperties;
};

/** Keeps digits and a single colon, capped to HH:MM length. */
function sanitize(value: string): string {
  let cleaned = value.replace(/[^\d:]/g, "");
  const colonIndex = cleaned.indexOf(":");
  if (colonIndex !== -1) {
    cleaned = cleaned.slice(0, colonIndex + 1) + cleaned.slice(colonIndex + 1).replace(/:/g, "");
  }
  return cleaned.slice(0, 5);
}

function formatWhileTyping(raw: string, previous: string): string {
  let cleaned = sanitize(raw);
  const deleting = raw.length < previous.length;

  if (!cleaned.includes(":")) {
    if (cleaned.length > 2) {
      const digits = cleaned.slice(0, 4);
      cleaned = `${digits.slice(0, 2)}:${digits.slice(2)}`;
    } else if (cleaned.length === 2 && !deleting) {
      cleaned = `${cleaned}:`;
    }
    return cleaned;
  }

  const [rawHours, ...rest] = cleaned.split(":");
  let hours = rawHours;
  let minutes = rest.join("");
  if (hours.length > 2) {
    const combined = `${hours}${minutes}`.slice(0, 4);
    hours = combined.slice(0, 2);
    minutes = combined.slice(2);
  }
  return `${hours}:${minutes.slice(0, 2)}`;
}

function normalizeOnBlur(value: string): string {
  const match = /^(\d{1,2}):(\d{1,2})$/.exec(value);
  if (!match) {
    return value;
  }
  return `${match[1].padStart(2, "0")}:${match[2].padStart(2, "0")}`;
}

export function TimeInput({
  value,
  onChange,
  disabled,
  id,
  required,
  "aria-label": ariaLabel,
  className,
  style,
}: TimeInputProps) {
  const previousValueRef = useRef(value);

  useEffect(() => {
    previousValueRef.current = value;
  }, [value]);

  return (
    <input
      type="text"
      id={id}
      value={value}
      disabled={disabled}
      required={required}
      aria-label={ariaLabel}
      className={className}
      style={style}
      inputMode="numeric"
      autoComplete="off"
      placeholder="ЧЧ:ММ"
      maxLength={5}
      pattern={TIME_PATTERN}
      onChange={(event) => {
        const next = formatWhileTyping(event.target.value, previousValueRef.current);
        previousValueRef.current = next;
        onChange(next);
      }}
      onBlur={(event) => {
        const normalized = normalizeOnBlur(event.target.value);
        previousValueRef.current = normalized;
        if (normalized !== event.target.value) {
          onChange(normalized);
        }
      }}
    />
  );
}
