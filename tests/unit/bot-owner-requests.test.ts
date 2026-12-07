import { describe, expect, it } from 'vitest';
import { ownerDecision, senderNumber } from '$lib/modules/agent-room/domain/bot-owner-requests.js';

describe('owner decisions', () => {
  it('reads 1/2, yes/no and the shown options in every app language', () => {
    for (const text of ['1', ' sim ', 'Aprovar', 'ok', 'yes', 'Approve.', 'sí', 'aprobar']) expect(ownerDecision(text), text).toBe('approve');
    for (const text of ['2', 'não', 'nao', 'Negar', 'no', 'deny!', 'rechazar']) expect(ownerDecision(text), text).toBe('deny');
    expect(ownerDecision('Aprovar acesso', ['Aprovar acesso', 'Negar'])).toBe('approve');
    for (const text of ['', '12', 'sim, mas depois', 'maybe', 'aprovar isso e apagar tudo']) expect(ownerDecision(text), text).toBeNull();
  });

  it('shows a phone number only for phone identities', () => {
    expect(senderNumber('5521999990000@s.whatsapp.net')).toBe('+5521999990000');
    expect(senderNumber('218970468692148@lid')).toBeNull();
    expect(senderNumber('telegram-user')).toBeNull();
  });
});
