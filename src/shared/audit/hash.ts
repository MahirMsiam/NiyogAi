import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-json';

export const GENESIS_HASH = '0'.repeat(64);

export type HashedFields = {
  seq: bigint;
  occurredAt: Date;
  actorType: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  data: Record<string, unknown>;
};

export const entryHash = (prevHash: string, f: HashedFields): string =>
  createHash('sha256')
    .update(prevHash + canonicalJson(f))
    .digest('hex');
