import { describe, expect, it, vi } from 'vitest';
import { Lifecycle } from './lifecycle.js';

const logger = () => ({ info: vi.fn(), error: vi.fn() });

describe('Lifecycle', () => {
  it('para componentes em ordem reversa e só uma vez', async () => {
    const order: string[] = [];
    const lc = new Lifecycle(logger(), 1000);
    lc.onStop('a', async () => void order.push('a'));
    lc.onStop('b', async () => void order.push('b'));
    const [c1, c2] = await Promise.all([lc.stop('SIGTERM'), lc.stop('SIGINT')]);
    expect(order).toEqual(['b', 'a']);
    expect([c1, c2]).toEqual([0, 0]);
  });

  it('continua após falha de um componente e devolve código 1', async () => {
    const log = logger();
    const lc = new Lifecycle(log, 1000);
    const stopped = vi.fn(async () => undefined);
    lc.onStop('a', stopped);
    lc.onStop('b', async () => {
      throw new Error('boom');
    });
    expect(await lc.stop('SIGTERM')).toBe(1);
    expect(stopped).toHaveBeenCalled();
    expect(log.error).toHaveBeenCalled();
  });

  it('desiste após o prazo', async () => {
    const lc = new Lifecycle(logger(), 20);
    lc.onStop('lento', () => new Promise(() => undefined));
    expect(await lc.stop('SIGTERM')).toBe(1);
  });
});
