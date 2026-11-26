export function Skeleton({ className = 'h-5 w-full' }: { className?: string }) {
  return <div className={`animate-pulse rounded-sm bg-border/60 ${className}`} aria-hidden />;
}
