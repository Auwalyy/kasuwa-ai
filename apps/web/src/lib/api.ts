import type { ApiResponse, ErrorCode, ErrorDetail } from '@kasuwa/shared-types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    readonly status: number,
    readonly details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// Kept in memory only. It is supplied by the session endpoint after each page load.
let csrfToken: string | null = null;
export const setCsrfToken = (token: string | null) => {
  csrfToken = token;
};

export const csrfHeader = (): Record<string, string> =>
  csrfToken ? { 'X-CSRF-Token': csrfToken } : {};

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export async function api<T = null>(method: Method, path: string, body?: unknown): Promise<T> {
  // Files are sent as they are. Everything else is JSON.
  const isFile = body instanceof Blob;
  let response: Response;
  let result: ApiResponse<T>;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers: {
        ...(body !== undefined && {
          'Content-Type': isFile ? 'application/octet-stream' : 'application/json',
        }),
        ...(method !== 'GET' && csrfHeader()),
      },
      ...(body !== undefined && { body: isFile ? body : JSON.stringify(body) }),
    });
    result = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new ApiError('Could not reach KASUWA AI. Check your connection.', 'NETWORK_ERROR', 0);
  }
  if (!result.success) {
    throw new ApiError(result.message, result.error.code, response.status, result.error.details);
  }
  return result.data;
}
