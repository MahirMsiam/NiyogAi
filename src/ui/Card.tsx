import type { ReactNode } from 'react';

export function Card({
  children,
  as: Tag = 'div',
}: {
  children: ReactNode;
  as?: 'div' | 'article' | 'section' | 'li';
}) {
  return <Tag className="rounded-md border border-border bg-surface p-5">{children}</Tag>;
}
