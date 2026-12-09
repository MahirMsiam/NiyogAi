import { headers } from 'next/headers';
import { getContainer } from '@/container';

/** The signed-in user for this request, or null. Role checks stay in the identity module. */
export async function currentUser() {
  return getContainer().identity.getSessionUser(await headers());
}

/** Only same-locale local paths, so `?next=` cannot redirect off site. */
export function safeNext(next: string | string[] | undefined, locale: string, fallback: string): string {
  const v = typeof next === 'string' ? next : '';
  return v.startsWith(`/${locale}/`) && !v.includes('//') && !v.includes('\\') ? v : fallback;
}
