'use client';

import { useRouter } from 'next/navigation';
import { Button } from '@/ui/Button';

export function SignOutButton({ label, to }: { label: string; to: string }) {
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        await fetch('/api/auth/sign-out', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }).catch(() => undefined);
        router.replace(to);
        router.refresh();
      }}
    >
      {label}
    </Button>
  );
}
