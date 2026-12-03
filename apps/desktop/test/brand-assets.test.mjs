import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const approved = {
  'porta.ico': 'a6d875e7c211ad2abe07d1ea4f8387baed1fc38b2e92862f66dc4d7ae45cdb35',
  'porta-p07.ico': '015ca2e71f3c20de3b6880237175b903807fabd1d32424f2ec06a1908460c2dd',
  'porta-p12.ico': '4a004bc28ba6971711776e31a92241c45d2c03b3fcb042ee11f23734f9562a8b',
  'tray-idle.png': '6f8568ca90e916c30729a9be5a6aed9d99cf8df84a0c8a16516e34f89e3fe2d7',
  'tray-running.png': 'c2c955a4c71e2faaacba2fff796af32d53a666851de87f28482abe53969e77d8',
  'tray-approval.png': '333b2706015ae25d70243924c7fd57f3118481724d80dbc269137e334bf09d8c',
  'tray-uncertain.png': 'ef9eaa677c3f5143f950b0c7f77810f37bd1c226fcdca7cf4e584fc6d927722b',
};

test('desktop staging ships the finalized three #06 palettes and all four tray states', async () => {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  for (const [name, digest] of Object.entries(approved)) {
    const data = await readFile(new URL('../dist/brand/' + name, import.meta.url));
    assert.equal(createHash('sha256').update(data).digest('hex'), digest, name);
    if (name.endsWith('.ico')) {
      assert.equal(data.readUInt16LE(2), 1);
      assert.equal(data.readUInt16LE(4), sizes.length);
      sizes.forEach((size, i) => {
        const entry = 6 + i * 16;
        assert.equal(data[entry] || 256, size);
        assert.equal(data[entry + 1] || 256, size);
      });
    } else {
      assert.equal(data.readUInt32BE(16), 32);
      assert.equal(data.readUInt32BE(20), 32);
    }
  }
});
