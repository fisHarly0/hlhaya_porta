import { safeStorage } from 'electron';
import { DatabaseSync } from 'node:sqlite';

export const managedRef = /^(?:switchboard\/[a-z0-9][a-z0-9_-]{0,63}|remote-bridge\/bot)$/;

export class Vault {
  private db: DatabaseSync;
  private pending = new Map<string, Promise<void>>();
  private closing = false;
  constructor(
    file: string,
    private allowed: ReadonlySet<string>,
    private reserved: ReadonlySet<string> = allowed,
  ) {
    this.db = new DatabaseSync(file);
    this.db.exec('CREATE TABLE IF NOT EXISTS vault(ref TEXT PRIMARY KEY, encrypted BLOB NOT NULL)');
  }
  async close() {
    this.closing = true;
    await Promise.all(this.pending.values());
    this.db.close();
  }
  private ordered<T>(ref: string, operation: () => Promise<T> | T): Promise<T> {
    if (this.closing) return Promise.reject(Error('VAULT_CLOSED'));
    const result = (this.pending.get(ref) ?? Promise.resolve()).then(operation);
    const done = result.then(
      () => {},
      () => {},
    );
    this.pending.set(ref, done);
    void done.then(() => {
      if (this.pending.get(ref) === done) this.pending.delete(ref);
    });
    return result;
  }
  private async encrypt(ref: string, secret: string) {
    if (
      process.platform !== 'win32' ||
      !secret ||
      secret.length > 16384 ||
      !(await safeStorage.isAsyncEncryptionAvailable())
    )
      throw Error('UNAUTHORIZED_CREDENTIAL');
    const cipher = await safeStorage.encryptStringAsync(secret);
    this.db
      .prepare(
        'INSERT INTO vault(ref,encrypted) VALUES(?,?) ON CONFLICT(ref) DO UPDATE SET encrypted=excluded.encrypted',
      )
      .run(ref, cipher);
  }
  save(ref: string, secret: string) {
    return this.ordered(ref, () => {
      if (!this.allowed.has(ref)) throw Error('UNAUTHORIZED_CREDENTIAL');
      return this.encrypt(ref, secret);
    });
  }
  saveManaged(ref: string, secret: string, checkBinding: () => Promise<void>) {
    return this.ordered(ref, async () => {
      if (!managedRef.test(ref) || this.reserved.has(ref)) throw Error('UNAUTHORIZED_CREDENTIAL');
      await checkBinding();
      await this.encrypt(ref, secret);
    });
  }
  eraseManaged(ref: string) {
    return this.ordered(ref, () => {
      if (!managedRef.test(ref) || this.reserved.has(ref)) throw Error('UNAUTHORIZED_CREDENTIAL');
      this.db.prepare('DELETE FROM vault WHERE ref=?').run(ref);
    });
  }
  resolve(ref: string): Promise<string | null> {
    return this.ordered(ref, async () => {
      if (
        process.platform !== 'win32' ||
        (!this.allowed.has(ref) && (!managedRef.test(ref) || this.reserved.has(ref)))
      )
        return null;
      const row = this.db.prepare('SELECT encrypted FROM vault WHERE ref=?').get(ref);
      if (!(row?.encrypted instanceof Uint8Array)) return null;
      const value = await safeStorage.decryptStringAsync(Buffer.from(row.encrypted));
      return typeof value.result === 'string' ? value.result : null;
    });
  }
}
