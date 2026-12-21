import type { SessionUser } from '@/modules/identity';
import type { MyApplication } from '@/modules/pipeline';
import {
  createGateway,
  createRecordingTransport,
  fakeScript,
  type AiConfig,
  type LlmPort,
  type Purpose,
  type RecordedCall,
} from '@/shared/ai';
import { fixedClock } from '@/shared/kernel';
import { buildAiConfig } from '../../ai.config';
import { buildAssistant } from './assistant';
import type { TestDb } from './db';
import { sessionUser, U } from './onboarding';

export const levelUser = (n: number, role: 'candidate' | 'employee', level: number): SessionUser => ({
  ...sessionUser(U(n), role),
  accessLevel: level as SessionUser['accessLevel'],
});

export const app = (title: string, status: MyApplication['status'] = 'screening'): MyApplication => ({
  id: crypto.randomUUID(),
  jobTitleBn: `${title} (বাংলা)`,
  jobTitleEn: title,
  status,
  statusChangedAt: new Date('2026-12-15T09:00:00Z'),
  nextStep: 'wait_screening',
});

/**
 * The assistant over a test database with the real gateway on a recording fake transport, so a test can read the
 * full prompt of every model call. `apps` is what the read-only application list returns per user id.
 */
export function chatHarness(
  t: TestDb,
  o: {
    script?: (purpose: Purpose, input: string) => string;
    apps?: Record<string, MyApplication[]>;
    limits?: { user: number; ip: number; pub: number; global: number };
    appEnv?: string;
    llm?: LlmPort;
  } = {},
) {
  const rec = createRecordingTransport(o.script ?? fakeScript);
  const base = buildAiConfig({ dataClass: 'synthetic', appEnv: 'test', keys: { GROQ_API_KEY: 'k' } });
  const config: AiConfig = {
    ...base,
    providers: base.providers.map((p) => ({
      ...p,
      dailyRequestLimit: 2_147_483_647,
      dailyTokenLimit: Number.MAX_SAFE_INTEGER,
    })),
    routes: Object.fromEntries(Object.keys(base.routes).map((k) => [k, ['groq-gpt-oss-120b']])) as Record<
      Purpose,
      string[]
    >,
    shadow: {},
  };
  const llm =
    o.llm ??
    createGateway({
      db: t.db,
      config,
      clock: fixedClock('2035-01-01T10:00:00.000Z'),
      transport: rec.transport,
    });
  const asked: string[] = [];
  const a = buildAssistant(t, {
    llm,
    pipeline: {
      getApplicationsForUser: async (userId: string) => {
        asked.push(userId);
        return o.apps?.[userId] ?? [];
      },
    },
    limits: o.limits ?? { user: 1000, ip: 1000, pub: 1000, global: 100_000 },
    appEnv: o.appEnv ?? 'test',
  });
  const ask = (
    user: SessionUser | null,
    message: string,
    x: { conversationId?: string; ip?: string | null; locale?: 'bn' | 'en' } = {},
  ) =>
    a.chat.reply({
      user,
      ip: x.ip === undefined ? '10.0.0.1' : x.ip,
      locale: x.locale ?? 'en',
      message,
      conversationId: x.conversationId,
    });
  /** The prompt of a model call without the user's own question, so a typed marker is not counted as a leak. */
  const sourcesOf = (c: RecordedCall) =>
    c.messages
      .slice(1)
      .map((m) => m.content)
      .join('\n')
      .replace(/<question>[\s\S]*?<\/question>/g, '');
  return { a, ask, rec, asked, sourcesOf };
}
