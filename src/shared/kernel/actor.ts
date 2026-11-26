export type ActorType = 'candidate' | 'human' | 'system' | 'ai';
export type Actor = { type: ActorType; id: string | null };

export const SYSTEM: Actor = Object.freeze({ type: 'system', id: null });
