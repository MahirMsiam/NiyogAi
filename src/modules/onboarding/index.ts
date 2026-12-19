import type { Pipeline } from '@/modules/pipeline';
import type { Identity } from '@/modules/identity';
import { registerGuards } from './application/guards';
import { createDrafting, type DraftingDeps } from './application/drafting';

type Deps = Omit<DraftingDeps, 'pipeline' | 'identity'> & {
  pipeline: Pipeline;
  identity: Pick<Identity, 'getRoles' | 'getEmail'>;
};

/**
 * Offers and the employee record. Creating it registers the guards the pipeline requires before any
 * offer event (without them those events are refused), so build it before serving.
 */
export function createOnboarding(deps: Deps) {
  registerGuards(deps.pipeline.guards, { clock: deps.clock, identity: deps.identity });
  return { offers: { ...createDrafting(deps) } };
}

export type Onboarding = ReturnType<typeof createOnboarding>;
export type { OfferView, StaffOfferRow } from './application/drafting';
export type { OfferStatus } from './domain/offer';
