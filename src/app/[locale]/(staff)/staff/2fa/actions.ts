'use server';

import QRCode from 'qrcode';
import { currentUser } from '../../../_session';
import { getContainer } from '@/container';
import { isStaff } from '@/modules/identity';

/** Starts enrolment for the signed-in staff user and returns the QR code as a data URL. */
export async function startEnrolment(): Promise<{ qr: string } | { error: true }> {
  const user = await currentUser();
  if (!user || !isStaff(user.role) || user.mfaEnrolled) return { error: true };
  try {
    const { uri } = await getContainer().identity.mfa.enrol(user.id, user.email, { fromWeb: true });
    return { qr: await QRCode.toDataURL(uri, { width: 240, margin: 2 }) };
  } catch {
    return { error: true };
  }
}

export async function verifyCode(code: string): Promise<{ ok: boolean }> {
  const user = await currentUser();
  if (!user || !isStaff(user.role) || !/^\d{6}$/.test(code)) return { ok: false };
  return { ok: (await getContainer().identity.mfa.verify(user, code)).ok };
}
