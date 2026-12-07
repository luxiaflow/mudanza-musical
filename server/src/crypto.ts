import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Cifrado local de tokens (AES-256-GCM).
 * La clave se genera una vez y se guarda en data/.key (excluida de Git).
 * Protege contra fugas accidentales del archivo .db (p. ej. si lo compartes),
 * no contra alguien con acceso completo a tu usuario de Windows.
 */
export class TokenCipher {
  private key: Buffer;

  constructor(keyOrDir: Buffer | string) {
    if (Buffer.isBuffer(keyOrDir)) {
      this.key = keyOrDir;
      return;
    }
    const file = path.join(keyOrDir, '.key');
    if (fs.existsSync(file)) {
      this.key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    } else {
      this.key = crypto.randomBytes(32);
      fs.writeFileSync(file, this.key.toString('base64'), { mode: 0o600 });
    }
    if (this.key.length !== 32) throw new Error('Clave de cifrado inválida en data/.key');
  }

  encrypt(plain: string): string {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
  }

  decrypt(blob: string): string {
    const [iv, tag, enc] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
  }
}
