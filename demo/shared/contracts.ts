import { z } from 'zod';
import vocabulary from './rules.json' with { type: 'json' };
export const schema = vocabulary;
const predicate = z.object({
  kind: z.enum(schema.conditions),
  metric: z.enum(schema.metrics).optional(),
  op: z.string().optional(),
  value: z.union([z.string(), z.number(), z.boolean()]).nullish(),
  room: z.string().optional(),
  state: z.enum(schema.presence).optional(),
});
const action = z.object({ capability: z.string(), value: z.union([z.number(), z.boolean(), z.string()]) });
export const ruleInput = z
  .object({
    trigger: z
      .object({ kind: z.enum(schema.triggers).optional() })
      .passthrough()
      .optional(),
    action_type: z.enum(schema.targets).optional(),
    condition_logic: z.enum(schema.logic).optional(),
    conditions: z.array(predicate).max(schema.max_conditions).optional(),
    actions: z.array(action).max(schema.max_actions).optional(),
    else_actions: z.array(action).max(schema.max_actions).nullish(),
  })
  .passthrough();
export type Condition = z.infer<typeof predicate>;
export type CapabilityAction = z.infer<typeof action>;
export interface SceneGroup {
  id: string;
  role: string;
  scope: string;
  caps: Record<string, CapabilityAction['value']>;
  delay_sec: number;
  when?: { metric: string; op: string; value: string | boolean | number };
  else_caps?: Record<string, CapabilityAction['value']>;
}
export interface RuleDraft {
  id: string;
  name: string;
  trigger: Condition & { hour?: number | null; event?: string };
  conditions: Condition[];
  condition_logic: 'all' | 'any';
  enabled: boolean;
  builtin: boolean;
  action_type: 'scene' | 'device' | 'cluster_role';
  scope: string;
  scene_id: string | null;
  device_id: string | null;
  target_role: string | null;
  actions: CapabilityAction[];
  else_actions: CapabilityAction[];
}
