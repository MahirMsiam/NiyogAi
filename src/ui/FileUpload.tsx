'use client';

import { useRef, useState } from 'react';
import { Field, controlClass, describedBy } from './Input';

const TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/** Early feedback only: the server re-checks type by file signature and size (never trust the client). */
export function cvProblem(file: File, maxBytes: number): 'type' | 'size' | null {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (!(ext === 'pdf' || ext === 'docx')) return 'type';
  if (file.type && file.type !== TYPES[ext]) return 'type';
  return file.size > maxBytes ? 'size' : null;
}

export function FileUpload({
  id,
  label,
  helper,
  error,
  maxBytes,
  accept = '.pdf,.docx',
  labels,
  onChange,
}: {
  id: string;
  label: string;
  helper?: string;
  error?: string;
  maxBytes: number;
  accept?: string;
  labels: { selected: (name: string, kb: number) => string; remove: string };
  onChange: (file: File | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  return (
    <Field id={id} label={label} helper={helper} error={error}>
      <input
        ref={input}
        id={id}
        name={id}
        type="file"
        accept={accept}
        className={`${controlClass} py-2`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy({ id, helper, error })}
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          setFile(f);
          onChange(f);
        }}
      />
      {file ? (
        <p className="flex flex-wrap items-center gap-3 text-body-sm" data-max={maxBytes}>
          <span>{labels.selected(file.name, Math.ceil(file.size / 1024))}</span>
          <button
            type="button"
            className="min-h-11 rounded-sm px-2 text-primary underline"
            onClick={() => {
              if (input.current) input.current.value = '';
              setFile(null);
              onChange(null);
            }}
          >
            {labels.remove}
          </button>
        </p>
      ) : null}
    </Field>
  );
}
