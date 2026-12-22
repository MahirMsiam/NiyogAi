export type FunnelStage = 'screening' | 'assessment' | 'viva' | 'offer';
export type FunnelRow = {
  stage: FunnelStage;
  reached: number;
  passed: number;
  notPassed: number;
  left: number;
  inProgress: number;
};

/** `n` applications with the same status that have, or have not, an advance at each stage. */
export type Standing = {
  status: string;
  screening: boolean;
  assessment: boolean;
  viva: boolean;
  n: number;
};

const STAGES = ['screening', 'assessment', 'viva', 'offer'] as const;
const NOT_PASSED = ['declined', 'not_selected'];
const LEFT = ['lapsed', 'withdrawn', 'offer_declined'];

/** An application stands at the first stage it has not passed. Passing the offer stage means hired (ANL-01). */
export function buildFunnel(groups: Standing[]): FunnelRow[] {
  const rows: FunnelRow[] = STAGES.map((stage) => ({
    stage,
    reached: 0,
    passed: 0,
    notPassed: 0,
    left: 0,
    inProgress: 0,
  }));
  for (const g of groups) {
    const hired = g.status === 'hired';
    const passed = [g.screening, g.assessment, g.viva, hired];
    for (const [i, row] of rows.entries()) {
      row.reached += g.n;
      if (hired || passed[i]) {
        row.passed += g.n;
        continue;
      }
      if (NOT_PASSED.includes(g.status)) row.notPassed += g.n;
      else if (LEFT.includes(g.status)) row.left += g.n;
      else row.inProgress += g.n;
      break;
    }
  }
  return rows;
}
