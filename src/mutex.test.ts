import { describe, expect, it } from 'vitest';
import { withLock } from './mutex';

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe('withLock', () => {
  it('serializes concurrent operations and returns values in order', async () => {
    const order: number[] = [];

    const a = withLock(async () => {
      order.push(1);
      await delay(20);
      order.push(2);
      return 'a';
    });
    const b = withLock(async () => {
      order.push(3);
      await delay(10);
      order.push(4);
      return 'b';
    });

    const resultA = await a;
    const resultB = await b;

    expect(resultA).toBe('a');
    expect(resultB).toBe('b');
    // b must wait for a to finish, so order must be [1,2,3,4], never [1,3,...]
    expect(order).toEqual([1, 2, 3, 4]);
  });

  it('rejects with the inner error and keeps the chain usable', async () => {
    await expect(
      withLock(async () => {
        throw new Error('expected');
      }),
    ).rejects.toThrow('expected');

    const result = await withLock(async () => 'recovered');
    expect(result).toBe('recovered');
  });
});
