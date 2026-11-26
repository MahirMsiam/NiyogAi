export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export const fixedClock = (iso: string): Clock => {
  const ms = new Date(iso).getTime();
  return { now: () => new Date(ms) };
};
