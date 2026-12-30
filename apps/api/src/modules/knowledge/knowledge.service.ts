import type { KnowledgeSourceDetailDto, KnowledgeSourceDto } from '@kasuwa/shared-types';
import type { CreateKnowledgeInput, UpdateKnowledgeInput } from '@kasuwa/validators';
import { createHash } from 'node:crypto';
import type { ClientSession } from 'mongoose';
import type { AppContext } from '../../context.js';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';
import { AgentModel } from '../agents/agent.model.js';
import { recordAudit, type AuditAction } from '../audit/audit.service.js';
import { requireRoom } from '../billing/access.js';
import type { UserDocument } from '../users/user.model.js';
import { clean, readFileText } from './extract.js';
import { KnowledgeSourceModel, type KnowledgeSource } from './knowledge.model.js';
import { scheduleProcessing } from './processing.js';
import { mongoVectorStore } from './vector-store.js';

const MAX_SOURCES = 100;

type Summary = Omit<KnowledgeSource, 'text'> & { characters: number };
const toDto = (s: Summary): KnowledgeSourceDto => ({
  id: s._id.toString(),
  title: s.title,
  kind: s.kind,
  status: s.status,
  error: s.error ?? null,
  characters: s.characters,
  createdAt: s.createdAt.toISOString(),
  updatedAt: s.updatedAt.toISOString(),
});
const toDetail = (s: KnowledgeSource): KnowledgeSourceDetailDto => ({
  ...toDto({ ...s, characters: s.text.length }),
  text: s.text,
});
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const duplicate = (err: unknown) =>
  isDuplicateKeyError(err) ? conflict('Another source already has exactly this text') : err;
/** What makes a source be processed from the start, and stops any processing that is under way. */
const RESTART = {
  status: 'processing',
  error: null,
  jobId: null,
  lockedUntil: null,
  attempts: 0,
} as const;

function requireEmbedder({ embedder }: AppContext) {
  if (!embedder) {
    throw new AppError(503, 'AI_UNAVAILABLE', 'The knowledge base is not set up on this server');
  }
}

const audit = (
  session: ClientSession,
  actor: UserDocument,
  action: AuditAction,
  { businessId, _id, title }: KnowledgeSource,
) =>
  recordAudit(session, {
    businessId,
    actor,
    action,
    targetType: 'knowledge_source',
    targetId: _id,
    metadata: { title },
  });

export async function listSources({ businessId }: TenantContext): Promise<KnowledgeSourceDto[]> {
  const rows = await KnowledgeSourceModel.aggregate<Summary>([
    { $match: { businessId } },
    { $sort: { _id: -1 } },
    { $set: { characters: { $strLenCP: '$text' } } },
    { $unset: 'text' },
  ]);
  return rows.map(toDto);
}

export async function getSource({ businessId }: TenantContext, id: string) {
  const source = await KnowledgeSourceModel.findOne({ businessId, _id: id }).lean();
  if (!source) throw notFound('Source');
  return toDetail(source);
}

async function add(
  ctx: AppContext,
  { businessId }: TenantContext,
  actor: UserDocument,
  input: { kind: 'file' | 'text'; title: string; text: string },
): Promise<KnowledgeSourceDetailDto> {
  try {
    const source = await withTransaction(async (session) => {
      const [created] = await KnowledgeSourceModel.create(
        [{ businessId, ...input, textHash: hash(input.text) }],
        { session },
      );
      if (!created) throw new Error('Source was not created');
      const added = created.toObject() as KnowledgeSource;
      await audit(session, actor, 'knowledge.created', added);
      return added;
    });
    scheduleProcessing(ctx, businessId, source._id);
    return toDetail(source);
  } catch (err) {
    throw duplicate(err);
  }
}

async function checkRoom(ctx: AppContext, { businessId }: TenantContext) {
  requireEmbedder(ctx);
  if ((await KnowledgeSourceModel.countDocuments({ businessId })) >= MAX_SOURCES) {
    throw new AppError(409, 'LIMIT_REACHED', `A business can have ${MAX_SOURCES} sources`);
  }
  await requireRoom(businessId, 'documents');
}

export async function createText(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  { title, text }: CreateKnowledgeInput,
) {
  await checkRoom(ctx, tenant);
  return add(ctx, tenant, actor, { kind: 'text', title, text: clean(text) });
}

/** Keeps the text of the file and forgets the file. */
export async function createFromFile(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  filename: string,
  readBody: () => Promise<Buffer>,
) {
  await checkRoom(ctx, tenant);
  const text = await readFileText(filename, await readBody());
  const title = clean(filename.replace(/\.\w+$/, '')).slice(0, 120) || 'Document';
  return add(ctx, tenant, actor, { kind: 'file', title, text });
}

export async function updateSource(
  ctx: AppContext,
  { businessId }: TenantContext,
  actor: UserDocument,
  id: string,
  input: UpdateKnowledgeInput,
): Promise<KnowledgeSourceDetailDto> {
  requireEmbedder(ctx);
  const text = input.text && clean(input.text);
  try {
    const source = await withTransaction(async (session) => {
      const updated = await KnowledgeSourceModel.findOneAndUpdate(
        { businessId, _id: id },
        { ...input, ...(text && { text, textHash: hash(text) }), ...RESTART },
        { session, returnDocument: 'after' },
      ).lean();
      if (!updated) throw notFound('Source');
      // At once, so that agents never quote text that the owner has replaced.
      if (text) await mongoVectorStore.remove(session, { businessId, sourceId: updated._id });
      await audit(session, actor, 'knowledge.updated', updated);
      return updated;
    });
    scheduleProcessing(ctx, businessId, source._id);
    return toDetail(source);
  } catch (err) {
    throw duplicate(err);
  }
}

export async function reprocess(ctx: AppContext, tenant: TenantContext, id: string) {
  requireEmbedder(ctx);
  const { businessId } = tenant;
  const source = await KnowledgeSourceModel.findOneAndUpdate(
    { businessId, _id: id, status: { $ne: 'processing' } },
    RESTART,
    { returnDocument: 'after' },
  ).lean();
  if (!source) {
    await getSource(tenant, id);
    throw conflict('This source is already being processed');
  }
  scheduleProcessing(ctx, businessId, source._id);
  return toDetail(source);
}

export async function deleteSource(
  { businessId }: TenantContext,
  actor: UserDocument,
  id: string,
): Promise<void> {
  await withTransaction(async (session) => {
    const source = await KnowledgeSourceModel.findOneAndDelete(
      { businessId, _id: id },
      { session },
    ).lean();
    if (!source) throw notFound('Source');
    await mongoVectorStore.remove(session, { businessId, sourceId: source._id });
    await AgentModel.updateMany(
      { businessId, knowledge: source._id },
      { $pull: { knowledge: source._id } },
      { session },
    );
    await audit(session, actor, 'knowledge.deleted', source);
  });
}
