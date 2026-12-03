import { cp, realpath } from 'node:fs/promises';
await cp(new URL('./assets/', import.meta.url), await realpath(new URL('./dist/', import.meta.url)), {
  recursive: true,
});
