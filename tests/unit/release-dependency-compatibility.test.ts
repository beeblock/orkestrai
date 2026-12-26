import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

describe('fixed release dependencies retain their consumer contracts', () => {
  it('keeps both BullMQ repeat strategies hourly and respects start dates and time zones', () => {
    const { getNextMillis } = require('bullmq/dist/cjs/classes/repeat.js');
    const { defaultRepeatStrategy } = require('bullmq/dist/cjs/classes/job-scheduler.js');
    const now = Date.parse('2026-12-24T12:15:00Z');
    for (const next of [getNextMillis, defaultRepeatStrategy]) {
      expect(next(now, { pattern: '0 * * * *', tz: 'America/Sao_Paulo' })).toBe(Date.parse('2026-12-24T13:00:00Z'));
      expect(next(now, { pattern: '0 10 * * *', tz: 'America/Sao_Paulo' })).toBe(Date.parse('2026-12-24T13:00:00Z'));
      expect(next(now, { pattern: '0 * * * *', startDate: '2026-12-25T10:15:00Z' })).toBe(Date.parse('2026-12-25T11:00:00Z'));
      expect(() => next(now, { pattern: 'invalid schedule' })).toThrow();
    }
    expect(getNextMillis(now, { every: 60_000 })).toBe(now + 60_000);
  });

  it('parses and queries customer HTML through the actual CommonJS Cheerio consumer', () => {
    const { load } = require('cheerio');
    const $ = load('<main><ul><li class="item" data-id="one">Café &amp; chá</li><li class="item">Dois</li></ul></main>');
    expect($('main > ul > li.item:first-child').attr('data-id')).toBe('one');
    expect($('li.item').map((_index: number, item: unknown) => $(item).text()).get()).toEqual(['Café & chá', 'Dois']);
    expect($('main').html()).toContain('Café &amp; chá');
  });

  it('retains the ESM parse5 tree and Unicode serialization used by design imports', async () => {
    const { parseFragment, serialize } = await import('parse5');
    const document = parseFragment('<article title="A &amp; B"><strong>Olá 🐝</strong></article>');
    expect(serialize(document)).toBe('<article title="A &amp; B"><strong>Olá 🐝</strong></article>');
  });

  it('preserves protobuf encoding in the versions used by gRPC and WhatsApp', () => {
    for (const packageName of ['protobufjs', 'grpc-js-reflection-client/node_modules/protobufjs']) {
      const protobuf = require(packageName);
      const type = protobuf.parse('syntax="proto3"; message Report { string name = 1; uint32 count = 2; }').root.lookupType('Report');
      const value = { name: 'Beebots', count: 42 };
      expect(type.toObject(type.decode(type.encode(value).finish()))).toEqual(value);
    }
  });
});
