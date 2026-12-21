'use client';

import { useLocale } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { ChatView, MAX_CHAT_CHARS, type ChatItem, type ChatState } from './ChatView';

/**
 * The assistant on the career page, the candidate portal and the employee page. It sends only the message and a
 * conversation id: who the user is, their level and their history are decided on the server, never here.
 */
export function ChatPanel({ hrEmail }: { hrEmail: string }) {
  const locale = useLocale();
  const [items, setItems] = useState<ChatItem[]>([]);
  const [state, setState] = useState<ChatState>('idle');
  const [value, setValue] = useState('');
  const conversation = useRef<string>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const message = value.trim();
    if (!message || message.length > MAX_CHAT_CHARS || state === 'loading') return;
    setItems((x) => [...x, { role: 'user', text: message }]);
    setValue('');
    setState('loading');
    try {
      // randomUUID exists only in secure contexts; inside the try so a plain-http origin shows the error state.
      conversation.current ??= crypto.randomUUID();
      const res = await fetch(`/api/v1/assistant/messages?lang=${locale === 'en' ? 'en' : 'bn'}`, {
        method: 'POST',
        // Signed-in callers replay by this key; the public assistant ignores it.
        headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({ message, conversationId: conversation.current }),
      });
      if (!res.ok) return setState(res.status === 429 ? 'rate_limited' : 'error');
      const body = (await res.json()) as { answer: string; sources: { id: string; title: string }[] };
      setItems((x) => [...x, { role: 'assistant', text: body.answer, sources: body.sources }]);
      setState('idle');
    } catch {
      setState('error');
    }
  }

  return (
    <ChatView
      items={items}
      state={state}
      hrEmail={hrEmail}
      value={value}
      onChange={setValue}
      onSubmit={submit}
    />
  );
}
