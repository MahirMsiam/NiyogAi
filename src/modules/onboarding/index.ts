import type { JobsRuntime } from '@/shared/jobs';
import { createAcceptance } from './application/acceptance';
import { createCheckInHandlers } from './application/checkin-handlers';
import { createCheckIns } from './application/checkins';
import { createDocumentReview } from './application/document-review';
import { createDocuments } from './application/documents';
import { createDrafting, type OnboardingDeps } from './application/drafting';
import { registerOfferHandlers } from './application/expiry';
import { registerGuards } from './application/guards';
import { createRetention } from './application/retention';
import { createVerification } from './application/verify';
import { createViews } from './application/views';

/**
 * Offers and the employee record. Creating it registers the guards the pipeline requires before any
 * offer event (without them those events are refused), so build it before serving.
 */
export function createOnboarding(deps: OnboardingDeps) {
  registerGuards(deps.pipeline.guards, { clock: deps.clock, identity: deps.identity });
  const verification = createVerification(deps);
  const retention = createRetention(deps);
  const checkInHandlers = createCheckInHandlers(deps);
  return {
    review: createDocumentReview(deps),
    documents: {
      ...createDocuments(deps),
      verifyNow: verification.verifyNow,
      purgeExpired: retention.purgeExpired,
    },
    checkIns: {
      ...createCheckIns(deps),
      openNow: checkInHandlers.openNow,
      closeNow: checkInHandlers.closeNow,
    },
    offers: { ...createDrafting(deps), ...createAcceptance(deps), ...createViews(deps) },
    register: (runtime: JobsRuntime): void => {
      registerOfferHandlers(runtime, deps);
      verification.register(runtime);
      retention.register(runtime);
      checkInHandlers.register(runtime);
    },
  };
}

export type Onboarding = ReturnType<typeof createOnboarding>;
export type { OfferView, StaffOfferRow } from './application/drafting';
export type { OfferStatus } from './domain/offer';
export {
  createFakeVerifier,
  SEEDED_MISMATCH_NIDS,
  SEEDED_MISMATCH_TITLES,
} from './infrastructure/fake-verifier';
export type { StaffDocumentRow } from './application/document-review';
export type { DocumentView } from './application/documents';
export type { DocumentVerifier, VerifyInput, VerifyResult } from './application/verifier-port';
export { MAX_DOCUMENT_BYTES } from './domain/document';
export type { CheckInView, StaffCheckInRow } from './application/checkins';
export { CHECKIN_DAYS, CHECKIN_NOTICE_VERSION, QUESTION_COUNT } from './domain/checkin';
