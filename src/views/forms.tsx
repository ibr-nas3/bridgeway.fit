import { createContext, useContext, type Child } from "hono/jsx";
import type { Errors, Form } from "../domain/validation.ts";

export interface FormState { values: Form; errors: Errors }
const value = (s: FormState, name: string) => { const v = s.values[name]; return typeof v === "string" ? v : ""; };

export const titled = (state: FormState, title: string) => (Object.keys(state.errors).length ? `Error: ${title}` : title);

export function ErrorSummary({ errors, prefix = "", title = "Check the form" }: { errors: Errors; prefix?: string; title?: string }) {
  const entries = Object.entries(errors);
  if (!entries.length) return null;
  return (
    <div class="error-summary" role="alert" tabindex={-1} autofocus>
      <h2>{title}</h2>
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
    <div class={width ? `field ${width}` : "field"}>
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

export function Choices({ state, name, legend, options, type = "radio", hint, ends, prefix = "", scale, even }: {
  state: FormState; name: string; legend: string; options: readonly (readonly [string, string])[];
  type?: "radio" | "checkbox"; hint?: string; /** What each end of a scale means. */ ends?: readonly [string, string]; prefix?: string; scale?: boolean; /** Options share the width equally. */ even?: boolean;
}) {
  const id = prefix + name;
  const error = state.errors[name];
  const chosen = state.values[name];
  const isChosen = (v: string) => (Array.isArray(chosen) ? chosen.includes(v) : chosen === v);
  return (
    <fieldset class={["choices", scale && "scale", even && "even"].filter(Boolean).join(" ")} aria-describedby={[(hint || ends) && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined}>
      <legend>{legend}</legend>
      {hint && <p class="hint" id={`${id}-hint`}>{hint}</p>}
      {ends && <p class="hint ends" id={`${id}-hint`}><span>{ends[0]}<span class="vh">. </span></span><span>{ends[1]}</span></p>}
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

/** Why the button is off, or null when it works. */
const Off = createContext<string | null>(null);

/** In a read-only preview the fields can be tried, but the button stays off and says why. The server refuses the write as well. */
export function WriteForm({ action, canWrite, children, label, off = "Saving is switched off in this preview." }: { action: string; canWrite: boolean; children?: Child; label?: string; off?: string }) {
  return <form method="post" action={action} aria-label={label} novalidate><Off.Provider value={canWrite ? null : off}>{children}</Off.Provider>{!canWrite && <p class="off quiet">{off}</p>}</form>;
}
export function Submit({ children, class: className, name, value }: { children?: Child; class?: string; name?: string; value?: string }) {
  return <button class={className} name={name} value={value} disabled={useContext(Off) !== null}>{children}</button>;
}
