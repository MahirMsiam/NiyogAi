export function DemoBanner({ text }: { text: string }) {
  return (
    <p role="note" className="bg-warning-soft px-4 py-2 text-center text-body-sm text-foreground">
      {text}
    </p>
  );
}
