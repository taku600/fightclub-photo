import { test, assertEqual, assertClose } from './harness.js';

test('harness が動く', () => {
  assertEqual(1 + 1, 2);
  assertClose(0.1 + 0.2, 0.3, 1e-9);
});

test('harness が async の試験を待つ', async () => {
  const v = await new Promise((r) => setTimeout(() => r(42), 10));
  assertEqual(v, 42);
});
