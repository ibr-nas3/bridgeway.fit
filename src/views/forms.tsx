import type { Child } from "hono/jsx";
import type { Errors, Form } from "../domain/validation.ts";

export interface FormState { values: Form; errors: Errors }
const value = (s: FormState, name: string) => { const v = s.values[name]; return typeof v === "string" ? v : ""; };

export function ErrorSummary({ errors, prefix = "" }: { errors: Errors; prefix?: string }) {
  const entries = Object.entries(errors);
  if (!entries.length) return null;
  return (
    <div class="error-summary" role="alert">
      <h2>Check the form</h2>
      <ul>{entries.map(([field, message]) => <li><a href={`#${prefix}${field}`}>{message}</a></li>)}</ul>
    </div>
  );
}

interface FieldProps {
  state: FormState; name: string; label: string; hint?: string; prefix?: string;
  type?: "text" | "date" | "number"; min?: number; max?: number; maxlength?: number; multiline?: boolean; required?: boolean; width?: "short";
}
export function Field({ state, name, label, hint, prefix = "", type = "text", multiline, required = true, width, ...rest }: FieldProps) {
  const id = prefix + name;
  const error = state.errors[name];
  const common = {
    id, name, required, maxlength: rest.maxlength,
    "aria-describedby": [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined,
    "aria-invalid": error ? ("true" as const) : undefined,
  };
  return (
    <div class={`field ${width ?? ""}`}>
      <label for={id}>{label}{!required && " (optional)"}</label>
      {hint && <p class="hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p class="error" id={`${id}-error`}>{error}</p>}
      {multiline
        ? <textarea {...common} rows={3}>{value(state, name)}</textarea>
        : <input {...common} type={type} min={rest.min} max={rest.max} value={value(state, name)} />}
    </div>
  );
}

export function Select({ state, name, label, options, prefix = "", blank }: { state: FormState; name: string; label: string; options: readonly (readonly [string, string])[]; prefix?: string; blank?: string }) {
  const id = prefix + name;
  const error = state.errors[name];
  return (
    <div class="field">
      <label for={id}>{label}</label>
      {error && <p class="error" id={`${id}-error`}>{error}</p>}
      <select id={id} name={name} aria-describedby={error ? `${id}-error` : undefined} aria-invalid={error ? "true" : undefined}>
        {blank !== undefined && <option value="">{blank}</option>}
        {options.map(([v, text]) => <option value={v} selected={v === value(state, name)}>{text}</option>)}
      </select>
    </div>
  );
}

export function Choices({ state, name, legend, options, type = "radio", hint, prefix = "", scale }: {
  state: FormState; name: string; legend: string; options: readonly (readonly [string, string])[];
  type?: "radio" | "checkbox"; hint?: string; prefix?: string; scale?: boolean;
}) {
  const id = prefix + name;
  const error = state.errors[name];
  const chosen = state.values[name];
  const isChosen = (v: string) => (Array.isArray(chosen) ? chosen.includes(v) : chosen === v);
  return (
    <fieldset class={`choices ${scale ? "scale" : ""}`} aria-describedby={[hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined}>
      <legend>{legend}</legend>
      {hint && <p class="hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p class="error" id={`${id}-error`}>{error}</p>}
      <div class="options">
        {options.map(([v, text], i) => (
          <label><input type={type} id={i === 0 ? id : `${id}-${v}`} name={name} value={v} checked={isChosen(v)} required={type === "radio"} /><span>{text}</span></label>
        ))}
      </div>
    </fieldset>
  );
}
export const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => [String(from + i), String(from + i)] as const);

/** Native `disabled` keeps read-only previews honest: the server refuses the write as well. */
export function WriteForm({ action, canWrite, children, label }: { action: string; canWrite: boolean; children?: Child; label?: string }) {
  return <form method="post" action={action} aria-label={label} novalidate><fieldset class="bare" disabled={!canWrite}>{children}</fieldset></form>;
}
