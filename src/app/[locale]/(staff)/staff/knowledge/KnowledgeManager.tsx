'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import type { KnowledgeView } from '@/modules/assistant';
import { Button } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { EmptyState } from '@/ui/EmptyState';
import { Input } from '@/ui/Input';
import { Select } from '@/ui/Select';
import { StatusBadge } from '@/ui/StatusBadge';
import { KnowledgePreview } from './KnowledgePreview';

type Form = { title: string; lang: string; body: string; level: string };
const BLANK: Form = { title: '', lang: 'bn', body: '', level: '0' };

/** Write, level, preview, publish. Everything shown is plain text (never HTML); the server checks every rule again. */
export function KnowledgeManager({ docs }: { docs: KnowledgeView[] }) {
  const t = useTranslations('staff.knowledge');
  const format = useFormatter();
  const router = useRouter();
  const [editing, setEditing] = useState<KnowledgeView | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef<string>(null);

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const start = (d: KnowledgeView | null) => {
    setEditing(d);
    setForm(d ? { title: d.title, lang: d.lang, body: d.body, level: String(d.level) } : BLANK);
    setError('');
    key.current = null;
  };

  async function send(url: string, method: 'POST' | 'PATCH', body?: unknown) {
    setBusy(true);
    setError('');
    key.current ??= crypto.randomUUID();
    let status = 0;
    try {
      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json', 'idempotency-key': key.current },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      status = res.status;
    } catch {
      status = 0;
    }
    setBusy(false);
    if (status >= 200 && status < 300) {
      if (body !== undefined) start(null); // a publish click must not wipe unsaved form edits
      return router.refresh();
    }
    if (status !== 0) key.current = null; // keep the key after a network failure so a retry replays
    setError(status === 403 ? t('errorForbidden') : status === 400 ? t('errorInvalid') : t('errorGeneric'));
  }

  const save = () => {
    const payload = { title: form.title, lang: form.lang, body: form.body, level: Number(form.level) };
    return editing
      ? send(`/api/v1/staff/knowledge/${editing.id}`, 'PATCH', payload)
      : send('/api/v1/staff/knowledge', 'POST', payload);
  };
  const levels = [0, 1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: t(`level.${n}`) }));

  return (
    <div className="grid gap-8">
      <form
        className="grid max-w-prose gap-4"
        aria-labelledby="kb-form-title"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2 id="kb-form-title" className="text-h2 font-semibold">
          {editing ? t('editTitle') : t('newTitle')}
        </h2>
        {editing?.status === 'published' ? (
          <p role="note" className="rounded-md border border-border bg-warning-soft p-3 text-warning">
            {t('editNotice')}
          </p>
        ) : null}
        <Input
          id="kb-title"
          label={t('field.title')}
          value={form.title}
          onChange={(e) => set({ title: e.target.value })}
          maxLength={200}
          required
        />
        <Select
          id="kb-lang"
          label={t('field.lang')}
          value={form.lang}
          onChange={(e) => set({ lang: e.target.value })}
          options={[
            { value: 'bn', label: t('lang.bn') },
            { value: 'en', label: t('lang.en') },
          ]}
        />
        <Select
          id="kb-level"
          label={t('field.level')}
          helper={t('levelHelp')}
          value={form.level}
          onChange={(e) => set({ level: e.target.value })}
          options={levels}
        />
        <div className="flex flex-col gap-1">
          <label htmlFor="kb-body" className="font-medium">
            {t('field.body')}
          </label>
          <textarea
            id="kb-body"
            name="body"
            className="min-h-48 w-full rounded-sm border border-border-strong bg-surface p-3 text-body"
            value={form.body}
            onChange={(e) => set({ body: e.target.value })}
            maxLength={20000}
            required
          />
        </div>
        <section aria-labelledby="kb-preview" className="rounded-md border border-border p-3">
          <h3 id="kb-preview" className="text-body-sm font-medium text-muted-foreground">
            {t('preview')}
          </h3>
          <KnowledgePreview title={form.title} body={form.body} />
        </section>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>
            {editing ? t('save') : t('create')}
          </Button>
          {editing ? (
            <Button type="button" variant="secondary" onClick={() => start(null)}>
              {t('cancel')}
            </Button>
          ) : null}
        </div>
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      </form>

      {docs.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <DataTable
          caption={t('caption')}
          rows={docs}
          rowKey={(d) => d.id}
          columns={[
            {
              key: 'title',
              header: t('col.title'),
              cell: (d) => <span className="break-words">{d.title}</span>,
            },
            { key: 'level', header: t('col.level'), cell: (d) => t(`level.${d.level}`) },
            {
              key: 'status',
              header: t('col.status'),
              cell: (d) => (
                <StatusBadge
                  tone={d.status === 'published' ? 'advance' : 'borderline'}
                  label={t(`status.${d.status}`)}
                />
              ),
            },
            {
              key: 'updated',
              header: t('col.updated'),
              cell: (d) => format.dateTime(d.updatedAt, { dateStyle: 'medium', timeZone: 'Asia/Dhaka' }),
            },
            {
              key: 'actions',
              header: t('col.actions'),
              cell: (d) => (
                <div className="flex min-w-40 flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => start(d)}>
                    {t('edit')}
                    <span className="sr-only"> {d.title}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busy}
                    onClick={() => {
                      key.current = null;
                      void send(
                        `/api/v1/staff/knowledge/${d.id}/${d.status === 'published' ? 'unpublish' : 'publish'}`,
                        'POST',
                      );
                    }}
                  >
                    {d.status === 'published' ? t('unpublish') : t('publish')}
                    <span className="sr-only"> {d.title}</span>
                  </Button>
                </div>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
