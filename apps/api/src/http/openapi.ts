import { z } from 'zod';
import type { RouteDoc } from './route.js';

/** Builds the OpenAPI document from the same declarations that register the routes. */
export function buildOpenApi(docs: RouteDoc[]) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const doc of docs) {
    const path = doc.path.replace(/:(\w+)/g, '{$1}');
    const pathParams = [...doc.path.matchAll(/:(\w+)/g)].map(([, name]) => ({
      name,
      in: 'path',
      required: true,
      schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
    }));
    const querySchema = doc.query && z.toJSONSchema(doc.query, { io: 'input' });
    const queryParams = Object.entries(querySchema?.properties ?? {}).map(([name, schema]) => ({
      name,
      in: 'query',
      required: querySchema?.required?.includes(name) ?? false,
      schema,
    }));
    const isPublic = doc.access === 'public';
    const error = { $ref: '#/components/responses/Error' };

    (paths[path] ??= {})[doc.method] = {
      summary: doc.summary,
      description:
        doc.access === 'public' || doc.access === 'user'
          ? undefined
          : `Requires the \`${doc.access}\` permission in the business.`,
      tags: [doc.path.split('/')[1]],
      security: isPublic ? [] : [{ session: [], ...(doc.method !== 'get' && { csrf: [] }) }],
      parameters: [...pathParams, ...queryParams],
      ...(doc.body && {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: z.toJSONSchema(doc.body, { io: 'input', unrepresentable: 'any' }),
            },
          },
        },
      }),
      responses: {
        [doc.status]: {
          description: 'Success',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Success' } } },
        },
        400: error,
        ...(!isPublic && { 401: error, 403: error }),
        ...(pathParams.length > 0 && { 404: error }),
        429: error,
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'KASUWA AI API', version: '1.0.0' },
    servers: [{ url: '/api/v1' }],
    paths,
    components: {
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: 'kasuwa_session' },
        csrf: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
      },
      schemas: {
        Success: {
          type: 'object',
          required: ['success', 'message', 'data'],
          properties: { success: { const: true }, message: { type: 'string' }, data: {} },
        },
        Error: {
          type: 'object',
          required: ['success', 'message', 'error'],
          properties: {
            success: { const: false },
            message: { type: 'string' },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                requestId: { type: 'string' },
                details: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { path: { type: 'string' }, message: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
      },
      responses: {
        Error: {
          description: 'Error',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
      },
    },
  };
}
