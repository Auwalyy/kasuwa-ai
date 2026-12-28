import type { KnowledgeFileType } from '@kasuwa/shared-types';
import { Worker } from 'node:worker_threads';
import { AppError } from '../../utils/errors.js';

const TIMEOUT = 20_000;
const MAX_CHARACTERS = 400_000;
const MIN_CHARACTERS = 20;
const MAX_WORKERS = 2;
let running = 0;

const invalid = (message: string) =>
  new AppError(400, 'VALIDATION_ERROR', message, [{ path: 'file', message }]);
const REASONS: Record<string, string> = {
  PASSWORD: 'This PDF is protected with a password',
  TOO_MANY_PAGES: 'This PDF has more than 200 pages. Split it into smaller files.',
};

/** The type follows from the name, and the content has to match it. */
function detect(filename: string, data: Buffer): KnowledgeFileType {
  const type = /\.(pdf|docx|txt|md)$/i.exec(filename)?.[1]?.toLowerCase();
  if (!type) throw invalid('Choose a PDF, DOCX, TXT or MD file');
  const start = data.subarray(0, 5).toString('latin1');
  const matches =
    type === 'pdf' ? start === '%PDF-' : type === 'docx' ? start.startsWith('PK\x03\x04') : true;
  if (!matches) throw invalid('The content of this file does not match its name');
  return type as KnowledgeFileType;
}

function decode(data: Buffer): string {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    if (!text.includes('\0')) return text;
  } catch {
    // Handled below.
  }
  throw invalid('This is not a UTF-8 text file. Save it as UTF-8 and try again.');
}

function readInWorker(type: 'pdf' | 'docx', data: Buffer): Promise<string> {
  const file = import.meta.url.endsWith('.ts') ? './extract-worker.ts' : './extract-worker.js';
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(file, import.meta.url), {
      workerData: { type, data: new Uint8Array(data) },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
      // Nothing from the environment, because it contains secrets.
      env: {},
    });
    const finish = (result: { text?: string; error?: string }) => {
      clearTimeout(timer);
      void worker.terminate();
      if (result.text !== undefined) resolve(result.text);
      else reject(invalid(REASONS[result.error ?? ''] ?? 'This file could not be read'));
    };
    const timer = setTimeout(() => finish({}), TIMEOUT);
    worker.once('message', finish);
    worker.once('error', () => finish({}));
    worker.once('exit', () => finish({}));
  });
}

/** Removes characters without meaning that files often contain. */
export const clean = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex -- these are the characters to remove
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Returns the text of an uploaded file, or an error that explains what is wrong with it. */
export async function readFileText(filename: string, data: Buffer): Promise<string> {
  const type = detect(filename, data);
  let raw: string;
  if (type === 'pdf' || type === 'docx') {
    if (running >= MAX_WORKERS) {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Other files are being read. Try again soon.');
    }
    running++;
    try {
      raw = await readInWorker(type, data);
    } finally {
      running--;
    }
  } else raw = decode(data);
  const text = clean(raw);
  if (text.length < MIN_CHARACTERS) {
    throw invalid(
      type === 'pdf'
        ? 'No text was found. Scanned pages and pictures cannot be read yet.'
        : 'This file contains almost no text',
    );
  }
  if (text.length > MAX_CHARACTERS) throw invalid('This file is too long. Split it into parts.');
  return text;
}
