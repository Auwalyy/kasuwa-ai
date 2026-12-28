/**
 * Reads one untrusted file in its own thread, which is stopped after a deadline. Imports only
 * packages, because Node.js runs this file directly in development.
 */
import mammoth from 'mammoth';
import { parentPort, workerData } from 'node:worker_threads';
import { inflateRawSync } from 'node:zlib';
import { extractText, getDocumentProxy } from 'unpdf';

const MAX_PAGES = 200;
const MAX_UNPACKED = 50 * 1024 * 1024;
const { type, data } = workerData as { type: 'pdf' | 'docx'; data: Uint8Array };

/**
 * A DOCX file is a ZIP archive, and a small one can unpack to gigabytes. This unpacks every entry
 * with a limit first, because the sizes that an archive states cannot be trusted.
 */
function checkUnpackedSize(zip: Buffer) {
  let left = MAX_UNPACKED;
  const end = zip.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (end < 0) throw new Error('NOT_A_ZIP');
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const compressed = zip.readUInt32LE(at + 20);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const content = zip.subarray(start, start + compressed);
    const isDeflated = zip.readUInt16LE(at + 10) === 8;
    left -= isDeflated
      ? inflateRawSync(content, { maxOutputLength: Math.max(left, 1) }).length
      : content.length;
    if (left <= 0) throw new Error('TOO_LARGE');
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
}

async function read(): Promise<string> {
  if (type === 'docx') {
    const buffer = Buffer.from(data);
    checkUnpackedSize(buffer);
    return (await mammoth.extractRawText({ buffer })).value;
  }
  const pdf = await getDocumentProxy(data, { maxImageSize: 16_777_216, verbosity: 0 });
  if (pdf.numPages > MAX_PAGES) throw new Error('TOO_MANY_PAGES');
  return (await extractText(pdf)).text.join('\n\n');
}

try {
  parentPort?.postMessage({ text: await read() });
} catch (err) {
  const { name, message } = err as Error;
  const known = name === 'PasswordException' ? 'PASSWORD' : message;
  parentPort?.postMessage({ error: known });
}
