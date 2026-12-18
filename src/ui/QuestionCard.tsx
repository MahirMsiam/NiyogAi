'use client';

import { useId } from 'react';
import { controlClass } from './Input';

type Common = {
  id: string;
  /** e.g. "Question 3 of 15". */
  position: string;
  prompt: string;
  disabled?: boolean;
};

type Mcq = Common & {
  kind: 'mcq';
  options: { id: string; text: string }[];
  value: string | null;
  onChange: (optionId: string) => void;
};

type Written = Common & {
  kind: 'written';
  value: string;
  maxWords: number;
  /** Live count from the domain's countWords (ui may not import module internals). */
  wordCount: number;
  labels: {
    answer: string;
    wordCount: (count: number, max: number) => string;
    /** Shown in text (not colour alone) when over the limit. */
    overLimit: (max: number) => string;
  };
  onChange: (text: string) => void;
  onBlur?: () => void;
  onPaste?: () => void;
};

export function QuestionCard(props: Mcq | Written) {
  const uid = useId();
  const heading = (
    <>
      <p className="text-body-sm text-muted-foreground">{props.position}</p>
      <p className="whitespace-pre-line text-h3 font-medium">{props.prompt}</p>
    </>
  );
  if (props.kind === 'mcq') {
    return (
      <fieldset
        className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4"
        disabled={props.disabled}
      >
        <legend className="mb-2 flex flex-col gap-1 px-1">{heading}</legend>
        {props.options.map((o) => (
          <label
            key={o.id}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-sm border border-border-strong p-3 has-checked:border-primary has-checked:bg-primary-soft"
          >
            <input
              type="radio"
              name={props.id}
              value={o.id}
              checked={props.value === o.id}
              onChange={() => props.onChange(o.id)}
              className="mt-1 size-5 shrink-0"
            />
            <span>{o.text}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  const count = props.wordCount;
  const over = count > props.maxWords;
  const fieldId = `${props.id}-${uid}`;
  const countId = `${fieldId}-count`;
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4">
      <div className="flex flex-col gap-1">{heading}</div>
      <label htmlFor={fieldId} className="font-medium">
        {props.labels.answer}
      </label>
      <textarea
        id={fieldId}
        name={props.id}
        rows={8}
        value={props.value}
        disabled={props.disabled}
        className={`${controlClass} py-2`}
        aria-invalid={over ? true : undefined}
        aria-describedby={countId}
        onChange={(e) => props.onChange(e.target.value)}
        onBlur={props.onBlur}
        onPaste={props.onPaste}
      />
      {/* Not a live region on purpose: announcing every keystroke is noise. */}
      <p
        id={countId}
        className={`text-body-sm ${over ? 'font-medium text-danger' : 'text-muted-foreground'}`}
      >
        {props.labels.wordCount(count, props.maxWords)}
        {over ? ` ${props.labels.overLimit(props.maxWords)}` : ''}
      </p>
    </div>
  );
}
