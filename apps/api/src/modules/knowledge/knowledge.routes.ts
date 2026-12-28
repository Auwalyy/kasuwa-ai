import {
  MAX_KNOWLEDGE_FILE_BYTES,
  createKnowledgeSchema,
  knowledgeFileQuerySchema,
  knowledgeSearchSchema,
  updateKnowledgeSchema,
} from '@kasuwa/validators';
import express, { type Request, type Response } from 'express';
import { promisify } from 'node:util';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import { sharedLimiter } from '../../middleware/rate-limit.js';
import * as knowledge from './knowledge.service.js';
import { searchKnowledge } from './search.js';

const parseFile = promisify(
  express.raw({ type: 'application/octet-stream', limit: MAX_KNOWLEDGE_FILE_BYTES }),
);
/** Called by the handler, so that only members with permission can make the server read a file. */
async function readFile(req: Request, res: Response): Promise<Buffer> {
  await parseFile(req, res);
  return Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
}

export function knowledgeRoutes(api: ApiRouter, ctx: AppContext) {
  const base = '/businesses/:businessId/knowledge' as const;
  const one = `${base}/:sourceId` as const;
  const limiter = sharedLimiter({ name: 'knowledge', windowMinutes: 5, limit: 60 });

  api.tenant('get', base, 'knowledge:read', { summary: 'List knowledge sources' }, ({ tenant }) =>
    knowledge.listSources(tenant),
  );
  api.tenant(
    'post',
    base,
    'knowledge:write',
    { summary: 'Add a text', body: createKnowledgeSchema, status: 201, before: [limiter] },
    ({ auth, tenant, body }) => knowledge.createText(ctx, tenant, auth.user, body),
  );
  api.tenant(
    'post',
    `${base}/files`,
    'knowledge:write',
    {
      summary: 'Add a PDF, DOCX, TXT or MD file, sent as application/octet-stream',
      query: knowledgeFileQuerySchema,
      status: 201,
      before: [limiter],
    },
    ({ req, res, auth, tenant, query }) =>
      knowledge.createFromFile(ctx, tenant, auth.user, query.filename, () => readFile(req, res)),
  );
  api.tenant(
    'post',
    `${base}/search`,
    'knowledge:read',
    { summary: 'Find passages, as agents do', body: knowledgeSearchSchema, before: [limiter] },
    ({ tenant, body }) => searchKnowledge(ctx, tenant.businessId, body.query),
  );
  api.tenant(
    'get',
    one,
    'knowledge:read',
    { summary: 'Get a source with its text' },
    ({ tenant, id }) => knowledge.getSource(tenant, id('sourceId')),
  );
  api.tenant(
    'patch',
    one,
    'knowledge:write',
    { summary: 'Change a source', body: updateKnowledgeSchema, before: [limiter] },
    ({ auth, tenant, id, body }) =>
      knowledge.updateSource(ctx, tenant, auth.user, id('sourceId'), body),
  );
  api.tenant(
    'post',
    `${one}/reprocess`,
    'knowledge:write',
    { summary: 'Process a source again', before: [limiter] },
    ({ tenant, id }) => knowledge.reprocess(ctx, tenant, id('sourceId')),
  );
  api.tenant(
    'delete',
    one,
    'knowledge:write',
    { summary: 'Delete a source and everything agents know from it' },
    ({ auth, tenant, id }) => knowledge.deleteSource(tenant, auth.user, id('sourceId')),
  );
}
