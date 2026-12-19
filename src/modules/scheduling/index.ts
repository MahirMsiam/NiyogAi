import type { Jobs } from '@/modules/jobs';
import type { Identity } from '@/modules/identity';
import type { Notify } from '@/modules/notify';
import { ownedApplication, type Pipeline } from '@/modules/pipeline';
import type { createAssessmentSummaries } from '@/modules/evaluation';
import type { AuditWriter } from '@/shared/audit';
import type { Db } from '@/shared/db/client';
import type { EventPublisher, JobsRuntime } from '@/shared/jobs';
import type { Clock } from '@/shared/kernel';
import { createBookings, registerBookingHandlers } from './application/bookings';
import { registerGuards } from './application/guards';
import { createOutcome } from './application/outcome';
import { createScoring } from './application/scoring';
import { createSlots } from './application/slots';
import { registerTimers } from './application/timers';
import { createViews } from './application/views';
import { createVivaFeedback } from './application/viva-feedback';

type Deps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  notify: Notify;
  appUrl: string;
  jobs: Pick<Jobs, 'getJobSchedule' | 'getConfigVersion'>;
  identity: Pick<Identity, 'getRoles' | 'getEmail'>;
  pipeline: Pipeline;
  assessmentSummaries: ReturnType<typeof createAssessmentSummaries>;
};

/**
 * Viva slots, bookings, panel scores and the outcome. Creating it registers the guards the pipeline
 * requires before any viva decision (without them those decisions are refused), so build it before serving.
 */
export function createScheduling(deps: Deps) {
  const { db, clock, audit, pipeline, identity } = deps;
  registerGuards(pipeline.guards, { db, clock, identity });
  const scoring = createScoring({ db, clock, audit, lockStatus: pipeline.lockStatus });
  const bookingDeps = { ...deps, ownedApplication };
  const vivaFeedback = createVivaFeedback(deps);
  return {
    slots: createSlots({ db, clock, audit, identity }),
    bookings: createBookings(bookingDeps),
    scoring,
    vivaFeedback,
    outcome: createOutcome({ db, clock, audit, pipeline }),
    views: createViews({ db, clock, pipeline, assessmentSummaries: deps.assessmentSummaries, scoring }),
    register(runtime: JobsRuntime): void {
      registerBookingHandlers(runtime, bookingDeps);
      runtime.registerHandler(
        'scheduling.viva-feedback',
        ['ApplicationTransitioned'],
        vivaFeedback.onTransitioned,
      );
      registerTimers(runtime, {
        db,
        clock,
        audit,
        pipeline,
        jobs: deps.jobs,
        notify: deps.notify,
        emailOf: identity.getEmail,
      });
    },
  };
}

export type Scheduling = ReturnType<typeof createScheduling>;
export type { Slot, Slots } from './application/slots';
export type { Bookings, Booking } from './application/bookings';
export type { Scoring, ScoreRead, Sheet } from './application/scoring';
export type { Outcome } from './application/outcome';
export type { Views, VivaBrief, VivaListItem } from './application/views';
export type { VivaFeedback, VivaFeedbackDraft, VivaFeedbackRead } from './application/viva-feedback';
export type { VivaReport } from './domain/viva-report';
