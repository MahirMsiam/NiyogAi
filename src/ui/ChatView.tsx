import { useTranslations } from 'next-intl';
import type { FormEvent } from 'react';
import { Button } from './Button';
import { Field, controlClass } from './Input';

export type ChatItem = {
  role: 'user' | 'assistant';
  text: string;
  sources?: { id: string; title: string }[];
};
export type ChatState = 'idle' | 'loading' | 'error' | 'rate_limited';
export const MAX_CHAT_CHARS = 1000;

/**
 * The assistant chat as a pure view. Every text (a typed question, an answer, a source title) is shown as plain
 * escaped text in `whitespace-pre-wrap`; there is no HTML, markdown or link anywhere in it.
 */
export function ChatView({
  items,
  state,
  hrEmail,
  value,
  onChange,
  onSubmit,
}: {
  items: ChatItem[];
  state: ChatState;
  hrEmail: string;
  value: string;
  onChange: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
}) {
  const t = useTranslations('assistant');
  const busy = state === 'loading';
  return (
    <section aria-labelledby="chat-title" className="rounded-md border border-border bg-surface p-5">
      <h2 id="chat-title" className="text-h2 font-semibold">
        {t('title')}
      </h2>
      <p className="mt-2 max-w-prose text-body-sm text-muted-foreground">{t('intro')}</p>
      <p className="mt-2 max-w-prose text-body-sm font-medium" data-testid="chat-privacy">
        {t('privacy')}
      </p>
      <div
        role="log"
        aria-live="polite"
        aria-label={t('messagesLabel')}
        aria-busy={busy || undefined}
        className="mt-4 grid max-h-[28rem] gap-3 overflow-y-auto"
        data-testid="chat-log"
      >
        {items.length === 0 ? <p className="text-muted-foreground">{t('empty')}</p> : null}
        {items.map((m, i) => (
          <div
            key={i}
            data-role={m.role}
            className={`max-w-prose rounded-md p-3 ${m.role === 'user' ? 'bg-primary-soft' : 'border border-border'}`}
          >
            <p className="text-body-sm font-semibold">{m.role === 'user' ? t('you') : t('assistant')}</p>
            <p className="whitespace-pre-wrap break-words">{m.text}</p>
            {m.sources && m.sources.length > 0 ? (
              <div className="mt-2 text-body-sm text-muted-foreground">
                <p className="font-medium">{t('sources')}</p>
                <ul className="list-disc ps-5">
                  {m.sources.map((s) => (
                    <li key={s.id} className="break-words">
                      {s.title}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ))}
        {busy ? <p className="text-muted-foreground">{t('thinking')}</p> : null}
        {state === 'error' ? (
          <p role="alert" className="font-medium text-danger">
            {t('error')}
          </p>
        ) : null}
        {state === 'rate_limited' ? (
          <p role="alert" className="font-medium text-danger">
            {t('rateLimited')}
          </p>
        ) : null}
      </div>
      <form onSubmit={onSubmit} className="mt-4 grid gap-3">
        <Field id="chat-input" label={t('inputLabel')}>
          <textarea
            id="chat-input"
            name="message"
            rows={3}
            maxLength={MAX_CHAT_CHARS}
            required
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={`${controlClass} py-2`}
          />
        </Field>
        <div>
          <Button type="submit" loading={busy}>
            {busy ? t('sending') : t('send')}
          </Button>
        </div>
      </form>
      <p className="mt-4 text-body-sm text-muted-foreground">{t('contactHr', { email: hrEmail })}</p>
    </section>
  );
}
