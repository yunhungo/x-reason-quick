/**
 * @created 2026-12-12
 * @description 依据动作证据、验收条件和执行预算决定网页任务的进度与终态
 * @author yunhungo
 */
import { z } from 'zod';
import { pageExpectation } from './page-interaction';

export const taskBudget = { actions: 40, modelSteps: 40, perRequest: 20 } as const;
export const taskStatus = z.enum(['running', 'approval', 'paused', 'partial', 'complete', 'answered', 'declined', 'limit']);
export const taskPlan = z.object({
  steps: z.array(z.string().trim().min(1).max(80)).min(2).max(6),
  expect: pageExpectation,
});
export const pageCheck = z.object({
  tabId: z.number().int().positive(),
  path: z.string().max(2000),
  expect: pageExpectation,
});
export type PageCheck = z.infer<typeof pageCheck>;
export const receipt = z.object({
  kind: z.string().max(28),
  title: z.string().max(160),
  result: z.enum(['pending', 'verified', 'partial', 'blocked', 'needs-user']),
  identity: z.string().max(128).optional(),
  check: pageCheck.optional(),
  resolved: z.boolean().optional(),
  at: z.number(),
});
type Receipt = z.infer<typeof receipt>;
export type TaskBoundary = {
  paused: boolean;
  interrupted: boolean;
  awaiting: boolean;
  declined: boolean;
  failed: boolean;
  hasAnswer: boolean;
};
export const unresolved = (step: Receipt) => !step.resolved && step.result !== 'verified';
export function atLimit(state: { steps: Receipt[]; modelSteps: number }) {
  return state.modelSteps >= taskBudget.modelSteps || state.steps.length >= taskBudget.actions;
}
export function taskOutcome(state: {
  steps: Receipt[]; plan?: { met: boolean }; modelSteps: number; status: z.infer<typeof taskStatus>;
}, event: TaskBoundary): z.infer<typeof taskStatus> {
  if (state.status === 'limit') return 'limit';
  if (event.paused) return 'paused';
  const exhausted = atLimit(state);
  if (event.awaiting && !event.interrupted) return exhausted ? 'limit' : 'approval';
  if (event.declined) return 'declined';
  if (event.interrupted || event.failed || state.steps.some(unresolved) || state.plan?.met === false ||
      (!event.hasAnswer && !state.plan?.met && !state.steps.length)) return exhausted ? 'limit' : 'partial';
  return state.steps.some((step) => step.result === 'verified' || (step.resolved && step.check)) || state.plan?.met
    ? 'complete' : 'answered';
}

export async function actionIdentity(key: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function settleReceipt(prior: Receipt[], entry: Receipt): Receipt[] {
  // Retain the failed attempt for audit. A different control must never clear it.
  return [...prior.map((step) => entry.result === 'verified' && entry.identity && step.identity === entry.identity &&
    unresolved(step) ? { ...step, resolved: true } : step), entry];
}
