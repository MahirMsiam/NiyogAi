export type ScoreItem = {
  id: string;
  label: string;
  ratingText: string;
  percent: number;
  evidence: string[];
  reason: string;
};

/** Bar plus the number plus the quoted evidence: never colour alone (02 §3). */
export function ScoreBreakdown({
  items,
  labels,
}: {
  items: ScoreItem[];
  labels: { evidence: string; noEvidence: string };
}) {
  return (
    <ul className="flex flex-col gap-4">
      {items.map((c) => (
        <li key={c.id} className="rounded-md border border-border p-4">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="font-semibold">{c.label}</h3>
            <span className="font-medium">{c.ratingText}</span>
          </div>
          <div aria-hidden className="mt-2 h-2 rounded-sm bg-primary-soft">
            <div className="h-2 rounded-sm bg-primary" style={{ width: `${c.percent}%` }} />
          </div>
          {c.reason ? <p className="mt-2 text-body-sm">{c.reason}</p> : null}
          <p className="mt-2 text-caption font-medium text-muted-foreground">{labels.evidence}</p>
          {c.evidence.length === 0 ? (
            <p className="text-body-sm text-muted-foreground">{labels.noEvidence}</p>
          ) : (
            c.evidence.map((q) => (
              <blockquote key={q} className="mt-1 border-s-4 border-border-strong ps-3 text-body-sm">
                {q}
              </blockquote>
            ))
          )}
        </li>
      ))}
    </ul>
  );
}
