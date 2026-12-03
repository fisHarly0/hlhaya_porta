export type CredentialResolver = (ref: string) => Promise<string | null>;

export async function credential(resolve: CredentialResolver, ref: string, signal: AbortSignal) {
  signal.throwIfAborted();
  let stop!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    return await Promise.race([resolve(ref), aborted]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
