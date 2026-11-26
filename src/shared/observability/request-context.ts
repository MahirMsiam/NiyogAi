import { AsyncLocalStorage } from 'node:async_hooks';
import { newId } from '@/shared/kernel';

export type RequestContext = { correlationId: string };

const storage = new AsyncLocalStorage<RequestContext>();

export const runWithContext = <T>(ctx: RequestContext, fn: () => T): T => storage.run(ctx, fn);

/** The current request's correlation id, or a fresh one outside any request. */
export const getCorrelationId = (): string => storage.getStore()?.correlationId ?? newId();

export const hasContext = (): boolean => storage.getStore() !== undefined;
