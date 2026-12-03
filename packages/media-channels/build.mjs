import '../../scripts/build-package.mjs';
import { cp, realpath } from 'node:fs/promises';
import path from 'node:path';

// 裸 Node 产物与工作树共用相同的 start:mock 入口。
const dist = await realpath(new URL('./dist', import.meta.url));
await cp(new URL('./mock', import.meta.url), path.join(path.dirname(dist), 'mock'), { recursive: true });
