import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';

/**
 * Encrypts credentials before they are stored (AES-256-GCM). The context, such as the business and
 * the field, is authenticated: a value copied to another place cannot be decrypted there.
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(key: string) {
    this.key = Buffer.from(key, 'base64');
    if (this.key.length !== 32) throw new Error('The encryption key must have 32 bytes');
  }

  seal(value: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv).setAAD(Buffer.from(context));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [VERSION, ...[iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url'))].join(
      '.',
    );
  }

  open(sealed: string, context: string): string {
    const [version, iv = '', tag = '', data = ''] = sealed.split('.');
    if (version !== VERSION) throw new Error('Unknown format of an encrypted value');
    const bytes = (text: string) => Buffer.from(text, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', this.key, bytes(iv), { authTagLength: 16 })
      .setAAD(Buffer.from(context))
      .setAuthTag(bytes(tag));
    return Buffer.concat([decipher.update(bytes(data)), decipher.final()]).toString('utf8');
  }
}
