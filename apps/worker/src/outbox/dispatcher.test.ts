import { describe, expect, it } from 'vitest';
import { failureReason } from './dispatcher.js';

describe('failureReason', () => {
  it('inclui código e resposta SMTP, nunca a mensagem', () => {
    const err = Object.assign(new Error('550 recusado para atleta@exemplo.com'), {
      code: 'EENVELOPE',
      responseCode: 550,
    });
    expect(failureReason(err)).toBe('Error EENVELOPE 550');
  });

  it('ignora campos fora do formato esperado', () => {
    const err = Object.assign(new Error('x'), { code: 'atleta@exemplo.com', responseCode: '550' });
    expect(failureReason(err)).toBe('Error');
    expect(failureReason('texto')).toBe('Error');
  });
});
