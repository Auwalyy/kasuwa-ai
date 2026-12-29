import {
  AUTOMATION_RUN_STATUSES,
  AUTOMATION_TRIGGER_NAMES,
  type AutomationAction,
  type AutomationActionType,
  type AutomationCondition,
} from '@kasuwa/shared-types';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true }) as const;
const link = (ref: string) => ({ type: Schema.Types.ObjectId, ref, default: null }) as const;
const businessId = { ...id('Business'), immutable: true } as const;
const KEEP_RUNS = 180 * 86_400;

const automationSchema = new Schema(
  {
    businessId,
    name: { type: String, required: true },
    status: { type: String, enum: ['active', 'paused'], default: 'paused' },
    trigger: { type: String, enum: AUTOMATION_TRIGGER_NAMES, required: true },
    delayMinutes: { type: Number, required: true },
    // Checked by `automationSchema` in the validators package, the only way in.
    conditions: { type: Schema.Types.Mixed, required: true },
    actions: { type: Schema.Types.Mixed, required: true },
    /** For triggers about waiting: conversations up to this moment have been looked at. */
    scannedUntil: { type: Date, default: null },
  },
  { timestamps: true },
);
automationSchema.plugin(tenantScoped);
automationSchema.index({ businessId: 1, trigger: 1, status: 1 });
// For the sweep over all businesses.
automationSchema.index({ status: 1, trigger: 1 });

/**
 * One execution for one event. `waiting` leads to `running`, and from there to `succeeded`,
 * `failed`, `skipped`, or back to `waiting` for another attempt. The last three are final, except
 * that a person can try a failed run again.
 */
const runSchema = new Schema(
  {
    businessId,
    automationId: { ...id('Automation'), immutable: true },
    /** Names the event, so that the same one cannot start an automation twice. */
    key: { type: String, required: true, immutable: true },
    status: { type: String, enum: AUTOMATION_RUN_STATUSES, default: 'waiting' },
    reason: { type: String, default: null },
    customerId: link('Customer'),
    conversationId: link('Conversation'),
    orderId: link('Order'),
    productId: link('Product'),
    runAt: { type: Date, required: true },
    /** Copied when the first action starts, so that an edit cannot mix two versions in one run. */
    actions: { type: Schema.Types.Mixed, default: null },
    /** The next action. It advances in the same transaction as the action itself. */
    step: { type: Number, default: 0 },
    results: {
      type: [
        new Schema(
          {
            action: { type: String, required: true },
            outcome: { type: String, enum: ['done', 'skipped'], required: true },
            detail: { type: String, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    attempts: { type: Number, default: 0 },
    /** Who is working on it. Another process may take over after `lockedUntil`. */
    lock: { type: Schema.Types.ObjectId, default: null },
    lockedUntil: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, immutable: true, expires: KEEP_RUNS },
  },
  { timestamps: { createdAt: false, updatedAt: true } },
);
runSchema.plugin(tenantScoped);
runSchema.index({ businessId: 1, automationId: 1, key: 1 }, { unique: true });
runSchema.index({ businessId: 1, automationId: 1, _id: -1 });
runSchema.index({ businessId: 1, createdAt: -1 });
runSchema.index({ businessId: 1, customerId: 1 });
// For the sweep over all businesses.
runSchema.index({ status: 1, runAt: 1 });
runSchema.index({ lockedUntil: 1 }, { partialFilterExpression: { status: 'running' } });

type Typed<T, K extends keyof T, V> = Omit<T, K> & Record<K, V>;
export type Automation = Typed<
  Typed<InferSchemaType<typeof automationSchema>, 'actions', AutomationAction[]>,
  'conditions',
  AutomationCondition[]
> & { _id: Types.ObjectId };
export type AutomationRun = Typed<
  InferSchemaType<typeof runSchema>,
  'actions',
  AutomationAction[] | null
> & { _id: Types.ObjectId };
export interface StepResult {
  action: AutomationActionType;
  outcome: 'done' | 'skipped';
  detail: string;
}
export const AutomationModel = model('Automation', automationSchema);
export const AutomationRunModel = model('AutomationRun', runSchema);
