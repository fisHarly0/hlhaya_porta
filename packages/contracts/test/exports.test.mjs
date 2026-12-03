import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORBIDDEN_EXTRA_HEADER_NAMES } from '@hlhaya-porta/contracts';

test('compiled public entry exposes credential header policy', () => {
  assert.ok(FORBIDDEN_EXTRA_HEADER_NAMES.includes('authorization'));
  assert.ok(FORBIDDEN_EXTRA_HEADER_NAMES.includes('x-goog-api-key'));
});
