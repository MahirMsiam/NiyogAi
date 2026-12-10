import type { ComponentProps, ReactNode } from 'react';

type FieldProps = { id: string; label: string; helper?: string; error?: string };

export const describedBy = ({ id, helper, error }: Pick<FieldProps, 'id' | 'helper' | 'error'>) =>
  [helper && `${id}-help`, error && `${id}-err`].filter(Boolean).join(' ') || undefined;

/** Visible label, helper text and an error tied to the control with aria-describedby (02 §3). */
export function Field({ id, label, helper, error, children }: FieldProps & { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {helper ? (
        <p id={`${id}-help`} className="text-body-sm text-muted-foreground">
          {helper}
        </p>
      ) : null}
      {children}
      {error ? (
        <p id={`${id}-err`} className="text-body-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const controlClass =
  'min-h-11 w-full rounded-sm border border-border-strong bg-surface px-3 text-body aria-[invalid=true]:border-danger';

export function Input({ id, label, helper, error, ...rest }: ComponentProps<'input'> & FieldProps) {
  return (
    <Field id={id} label={label} helper={helper} error={error}>
      <input
        {...rest}
        id={id}
        name={rest.name ?? id}
        className={controlClass}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy({ id, helper, error })}
      />
    </Field>
  );
}
