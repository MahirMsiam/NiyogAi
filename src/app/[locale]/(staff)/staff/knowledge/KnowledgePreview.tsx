/** Title and body exactly as text: React escapes them, and `pre-wrap` keeps the line breaks. Never HTML. */
export function KnowledgePreview({ title, body }: { title: string; body: string }) {
  return (
    <>
      <p className="mt-2 break-words font-semibold">{title}</p>
      <div data-testid="kb-preview-body" className="mt-1 whitespace-pre-wrap break-words">
        {body}
      </div>
    </>
  );
}
