import {
  AGENT_TONES,
  AGENT_TOOL_NAMES,
  AGENT_TYPES,
  APPROVABLE_TOOLS,
  CHANNELS,
} from '@kasuwa/shared-types';
import { LANGUAGES } from '@kasuwa/validators';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true }) as const;
const optionalId = { type: Schema.Types.ObjectId, default: null } as const;
const businessId = { ...id('Business'), immutable: true } as const;

const agentSchema = new Schema(
  {
    businessId,
    name: { type: String, required: true },
    type: { type: String, enum: AGENT_TYPES, required: true, immutable: true },
    /** Derived from the type, for the index below. */
    audience: { type: String, enum: ['customers', 'team'], required: true, immutable: true },
    instructions: { type: String, default: '' },
    languages: { type: [{ type: String, enum: Object.keys(LANGUAGES) }], required: true },
    tone: { type: String, enum: AGENT_TONES, required: true },
    model: { type: String, required: true },
    channels: { type: [{ type: String, enum: CHANNELS }], default: [] },
    hours: {
      type: new Schema(
        {
          days: { type: [Number], required: true },
          from: { type: String, required: true },
          to: { type: String, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    tools: { type: [{ type: String, enum: AGENT_TOOL_NAMES }], default: [] },
    approvalTools: { type: [{ type: String, enum: APPROVABLE_TOOLS }], default: [] },
    knowledge: { type: [{ type: Schema.Types.ObjectId, ref: 'KnowledgeSource' }], default: [] },
    status: { type: String, enum: ['draft', 'active', 'paused'], default: 'draft' },
    /** Incremented by every change of behaviour. Activation needs a test of the same version. */
    version: { type: Number, default: 1 },
    testedVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);
agentSchema.plugin(tenantScoped);
agentSchema.index({ businessId: 1, _id: -1 });
// Two agents can never answer the same channel.
agentSchema.index(
  { businessId: 1, channels: 1 },
  { unique: true, partialFilterExpression: { status: 'active', audience: 'customers' } },
);

/** One use of an agent. It holds costs and outcomes, but nothing that customers wrote. */
const runSchema = new Schema(
  {
    businessId,
    agentId: id('Agent'),
    kind: { type: String, enum: ['conversation', 'chat'], required: true },
    conversationId: optionalId,
    status: {
      type: String,
      enum: ['running', 'completed', 'handed_off', 'superseded', 'failed'],
      default: 'running',
    },
    model: { type: String, required: true },
    language: { type: String, default: null },
    intent: { type: String, default: null },
    tools: {
      type: [
        new Schema(
          { name: { type: String, required: true }, ok: { type: Boolean, required: true } },
          { _id: false },
        ),
      ],
      default: [],
    },
    /** Titles of the knowledge sources that were read. */
    sources: { type: [String], default: [] },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    costMicros: { type: Number, default: 0 },
    durationMs: { type: Number, default: null },
    reason: { type: String, default: null },
  },
  { timestamps: true },
);
runSchema.plugin(tenantScoped);
runSchema.index({ businessId: 1, agentId: 1, _id: -1 });
runSchema.index({ businessId: 1, createdAt: -1 });
runSchema.index({ businessId: 1, conversationId: 1, createdAt: -1 });

/** A change that an agent made or wants to make for a customer. Erased with the customer. */
const actionSchema = new Schema(
  {
    businessId,
    agentId: id('Agent'),
    agentName: { type: String, required: true },
    runId: id('AgentRun'),
    conversationId: id('Conversation'),
    customerId: id('Customer'),
    tool: { type: String, enum: AGENT_TOOL_NAMES, required: true },
    input: { type: Schema.Types.Mixed, required: true },
    /** Recognises the same change requested again. */
    inputHash: { type: String, required: true },
    summary: { type: String, required: true },
    status: {
      type: String,
      enum: ['running', 'pending', 'succeeded', 'failed', 'rejected'],
      required: true,
    },
    /** What the agent is told, including the reason of a failure. */
    output: { type: Schema.Types.Mixed, default: null },
    decidedBy: optionalId,
  },
  { timestamps: true, minimize: false },
);
actionSchema.plugin(tenantScoped);
actionSchema.index({ businessId: 1, status: 1, _id: -1 });
actionSchema.index({ businessId: 1, conversationId: 1, _id: -1 });
actionSchema.index({ businessId: 1, customerId: 1 });

type WithId<T> = T & { _id: Types.ObjectId };
export type Agent = WithId<InferSchemaType<typeof agentSchema>>;
export type AgentRun = WithId<InferSchemaType<typeof runSchema>>;
export type AgentAction = WithId<InferSchemaType<typeof actionSchema>>;
export const AgentModel = model('Agent', agentSchema);
export const AgentRunModel = model('AgentRun', runSchema);
export const AgentActionModel = model('AgentAction', actionSchema);
