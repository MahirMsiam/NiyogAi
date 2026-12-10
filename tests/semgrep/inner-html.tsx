// Fixtures for niyog-dangerously-set-inner-html (this file is not SafeMarkdown.tsx, so it must fire).
declare const html: string;

export function Bad() {
  // ruleid: niyog-dangerously-set-inner-html
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Good() {
  // ok: niyog-dangerously-set-inner-html
  return <div>{html}</div>;
}
