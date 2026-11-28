import { z } from 'zod/v3';

/** Plan fields shared by saved workflows and portable bot files (which name agents instead of node ids). */
export const botWorkflowFields = {
  name: z.string().trim().min(1).max(80).optional(),
  trigger: z.union([z.string().trim().max(40).regex(/^\/[\p{L}\p{N}_-]+$/u), z.literal('')]),
  when: z.string().trim().max(2000).optional(),
  acknowledgmentMode: z.enum(['fixed', 'contextual']).optional(),
  acknowledgment: z.string().trim().max(1000),
  publicChat: z.boolean().optional(),
  outputDirectories: z.array(z.string().trim().min(1).max(160).refine(path => !path.startsWith('/') && !path.includes('\\')
    && !path.includes(':') && path.split('/').every(part => part && part !== '.' && part !== '..'))).max(8).optional(),
};
export const botWorkflowStepFields = {
  instructions: z.string().trim().min(1).max(6000),
  validation: z.string().trim().max(3000).optional(),
};
export function refineBotWorkflow(value: { trigger: string; when?: string; acknowledgmentMode?: 'fixed' | 'contextual'; acknowledgment: string }, context: z.RefinementCtx) {
  if (!value.trigger && !value.when?.trim()) context.addIssue({ code: z.ZodIssueCode.custom, path: ['when'], message: 'Describe when the workflow applies or choose a command.' });
  if (value.acknowledgmentMode !== 'contextual' && !value.acknowledgment) context.addIssue({ code: z.ZodIssueCode.custom, path: ['acknowledgment'], message: 'Provide the fixed acknowledgment.' });
}
export function refineUniqueBotWorkflows(plans: Array<{ id?: string; trigger: string }>, context: z.RefinementCtx) {
  const ids = new Set<string>(), triggers = new Set<string>();
  for (const [index, plan] of plans.entries()) {
    if (plan.id && ids.has(plan.id) || plan.trigger && triggers.has(plan.trigger)) context.addIssue({ code: z.ZodIssueCode.custom, path: [index], message: 'Workflow identities and commands must be unique.' });
    if (plan.id) ids.add(plan.id); if (plan.trigger) triggers.add(plan.trigger);
  }
}
/** Fixed owner-approved plan. Customer messages never choose targets or rules. */
export const botWorkflowSchema = z.object({
  id: z.string().uuid().optional(),
  ...botWorkflowFields,
  steps: z.array(z.object({ nodeId: z.string().uuid(), ...botWorkflowStepFields }).strict()).min(1).max(8),
}).strict().superRefine(refineBotWorkflow);
export const botWorkflowsSchema = z.array(botWorkflowSchema).max(32).superRefine(refineUniqueBotWorkflows);
export type BotWorkflow = z.infer<typeof botWorkflowSchema>;
export type BotWorkflowState = 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
export const botWorkflowProgressSchema = z.object({ id: z.string().uuid(), state: z.enum(['queued', 'running', 'waiting', 'completed', 'failed', 'cancelled']), index: z.number().int().min(0).max(8), total: z.number().int().min(1).max(8), taskIds: z.array(z.string().uuid()).max(8) }).strict();
export type BotWorkflowProgress = z.infer<typeof botWorkflowProgressSchema>;
