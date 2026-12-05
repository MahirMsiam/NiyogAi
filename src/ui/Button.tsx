import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'destructive';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-on-primary hover:opacity-90',
  secondary: 'border border-border-strong bg-surface text-foreground hover:bg-primary-soft',
  ghost: 'text-primary hover:bg-primary-soft',
  destructive: 'bg-danger text-on-primary hover:opacity-90',
};

export const buttonClass = (variant: Variant = 'primary', size: 'md' | 'sm' = 'md') =>
  `inline-flex items-center justify-center gap-2 rounded-md font-medium transition-[opacity,background-color] duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${
    size === 'md' ? 'min-h-11 px-5 text-body' : 'min-h-9 px-3 text-body-sm'
  } ${VARIANTS[variant]}`;

export function Button({
  variant,
  size,
  loading,
  children,
  ...rest
}: ComponentProps<'button'> & { variant?: Variant; size?: 'md' | 'sm'; loading?: boolean }) {
  return (
    <button
      {...rest}
      className={buttonClass(variant, size)}
      aria-busy={loading || undefined}
      disabled={rest.disabled || loading}
    >
      {loading ? (
        <span
          className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
          aria-hidden
        />
      ) : null}
      {children}
    </button>
  );
}

export function ButtonLink({
  href,
  variant,
  children,
}: {
  href: string;
  variant?: Variant;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={buttonClass(variant)}>
      {children}
    </Link>
  );
}
