import type { ReactNode } from 'react';

export type Column<T> = { key: string; header: string; cell: (row: T) => ReactNode };

/** Scrolls inside its own container (keyboard-focusable) with a sticky first column (02 §2.4). `relative` keeps absolutely placed sr-only text clipped, or it widens the page. */
export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
}: {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
}) {
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className="relative overflow-x-auto rounded-md border border-border bg-surface"
    >
      <table className="w-full border-collapse text-start text-body-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border bg-background">
            {columns.map((c, i) => (
              <th
                key={c.key}
                scope="col"
                className={`px-3 py-2 text-start font-semibold ${i === 0 ? 'sticky start-0 bg-background' : ''}`}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} className="border-b border-border last:border-b-0">
              {columns.map((c, i) => (
                <td
                  key={c.key}
                  className={`px-3 py-2 ${i === 0 ? 'sticky start-0 bg-surface font-medium' : ''}`}
                >
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
