import { safeStorage } from 'electron';
import { DatabaseSync } from 'node:sqlite';

export class Vault {
  private db: DatabaseSync;
  constructor(
    file: string,
    private allowed: ReadonlySet<string>,
  ) {
    this.db = new DatabaseSync(file);
    this.db.exec('CREATE TABLE IF NOT EXISTS vault(ref TEXT PRIMARY KEY, encrypted BLOB NOT NULL)');
  }
  close() {
    this.db.close();
  }
  async save(ref: string, secret: string) {
    if (
      process.platform !== 'win32' ||
      !this.allowed.has(ref) ||
      !secret ||
      secret.length > 16384 ||
      !(await safeStorage.isAsyncEncryptionAvailable())
    )
      throw new Error('凭据引用未授权或 Windows 加密不可用');
    const cipher = await safeStorage.encryptStringAsync(secret);
    this.db
      .prepare('INSERT INTO vault VALUES(?,?) ON CONFLICT(ref) DO UPDATE SET encrypted=excluded.encrypted')
      .run(ref, cipher);
  }
  async resolve(ref: string): Promise<string | null> {
    if (process.platform !== 'win32' || !this.allowed.has(ref)) return null;
    const row = this.db.prepare('SELECT encrypted FROM vault WHERE ref=?').get(ref);
    if (!(row?.encrypted instanceof Uint8Array)) return null;
    const value = await safeStorage.decryptStringAsync(Buffer.from(row.encrypted));
    return typeof value.result === 'string' ? value.result : null;
  }
}
