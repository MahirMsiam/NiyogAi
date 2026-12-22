import type { GroupLine } from '@/modules/trust';
import { StatusBadge } from './StatusBadge';

/** One bar per group showing the ratio, with a line at the limit. The bars are hidden from screen readers: the text and the table hold the same facts. */
export function FairnessChart({
  lines,
  limit,
  labels,
}: {
  lines: GroupLine[];
  limit: number;
  labels: {
    group: (group: string) => string;
    rate: (ratePct: number) => string;
    state: (state: GroupLine['state']) => string;
  };
}) {
  return (
    <ul className="flex flex-col gap-3">
      {lines.map((l) => (
        <li key={l.group}>
          <p className="font-medium">{labels.group(l.group)}</p>
          <p className="flex flex-wrap items-center gap-2 text-body-sm">
            {l.ratePct === null ? null : <span>{labels.rate(l.ratePct)}</span>}
            {l.state === 'warning' ? (
              <StatusBadge tone="action" label={labels.state(l.state)} />
            ) : (
              <span className="text-muted-foreground">{labels.state(l.state)}</span>
            )}
          </p>
          {l.ratio === null ? null : (
            <div aria-hidden="true" className="relative mt-1 h-3 rounded-sm bg-primary-soft">
              <div
                className={`h-3 rounded-sm ${l.state === 'warning' ? 'bg-warning' : 'bg-primary'}`}
                style={{ width: `${l.ratio * 100}%` }}
              />
              <div
                className="absolute inset-y-0 w-0.5 bg-foreground"
                style={{ insetInlineStart: `${limit * 100}%` }}
              />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
