import { redirect } from 'next/navigation';
import { currentUser } from '../../_session';

/** Signed in and second factor verified; otherwise send the user to the right step. */
export async function staffUser(locale: string) {
  const user = await currentUser();
  if (!user) redirect(`/${locale}/staff/sign-in`);
  if (!user.mfaVerified) redirect(`/${locale}/staff/2fa`);
  return user;
}
