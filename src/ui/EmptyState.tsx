import { Inbox } from 'lucide-react';
import type { ReactNode } from 'react';

export function EmptyState({ message, action }: { message: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-border bg-surface p-10 text-center">
      <Inbox className="size-8 text-muted-foreground" aria-hidden />
      <p className="text-muted-foreground">{message}</p>
      {action}
    </div>
  );
}
