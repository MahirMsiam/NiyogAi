import type { ComponentProps } from 'react';
import { controlClass, describedBy, Field } from './Input';

export function Select({
  id,
  label,
  helper,
  error,
  options,
  placeholder,
  ...rest
}: ComponentProps<'select'> & {
  id: string;
  label: string;
  helper?: string;
  error?: string;
  options: { value: string; label: string }[];
  placeholder?: string;
}) {
  return (
    <Field id={id} label={label} helper={helper} error={error}>
      <select
        {...rest}
        id={id}
        name={rest.name ?? id}
        className={controlClass}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy({ id, helper, error })}
      >
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}
