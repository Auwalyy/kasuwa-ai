import type { ApiResponse } from '@kasuwa/shared-types';
import { ApiError, csrfHeader } from './api';

export function saveFile(filename: string, content: Blob) {
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/** For answers that are a file. Faults arrive as JSON like everywhere else. */
export async function download(path: string, body: object, filename: string): Promise<void> {
  let response: Response;
  let content: Blob;
  try {
    response = await fetch(`/api/v1${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...csrfHeader() },
      body: JSON.stringify(body),
    });
    // Fails if the connection ended in the middle, so a part is never saved as the whole.
    content = await response.blob();
  } catch {
    throw new ApiError('The download was interrupted. Try again.', 'NETWORK_ERROR', 0);
  }
  if (!response.ok) {
    const answer = await content
      .text()
      .then((text) => JSON.parse(text) as ApiResponse<null>)
      .catch(() => null);
    throw answer && !answer.success
      ? new ApiError(answer.message, answer.error.code, response.status, answer.error.details)
      : new ApiError('The download failed. Try again.', 'INTERNAL_ERROR', response.status);
  }
  saveFile(filename, content);
}
