import type { JobsRuntime } from '@/shared/jobs';
import { createAcceptance } from './application/acceptance';
import { createDrafting, type OnboardingDeps } from './application/drafting';
import { registerOfferHandlers } from './application/expiry';
import { registerGuards } from './application/guards';
import { createViews } from './application/views';

/**
 * Offers and the employee record. Creating it registers the guards the pipeline requires before any
 * offer event (without them those events are refused), so build it before serving.
 */
export function createOnboarding(deps: OnboardingDeps) {
  registerGuards(deps.pipeline.guards, { clock: deps.clock, identity: deps.identity });
  return {
    offers: { ...createDrafting(deps), ...createAcceptance(deps), ...createViews(deps) },
    register: (runtime: JobsRuntime): void => registerOfferHandlers(runtime, deps),
  };
}

export type Onboarding = ReturnType<typeof createOnboarding>;
export type { OfferView, StaffOfferRow } from './application/drafting';
export type { OfferStatus } from './domain/offer';
