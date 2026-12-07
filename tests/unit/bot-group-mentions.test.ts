import { describe, expect, it } from 'vitest';

// Same rule as PersonalBotService group_send: @todos / @all / @everyone address every member.
const everyone = (body: string) => /(?:^|[\s(])@(?:todos|all|everyone)(?![\p{L}\p{N}_-])/iu.test(body);

describe('addressing every bot in a group', () => {
  it('accepts @todos, @all and @everyone as whole words, anywhere', () => {
    for (const body of ['@todos digam oi', 'oi @all', 'Pessoal (@Everyone) respondam', '@TODOS']) expect(everyone(body), body).toBe(true);
  });
  it('ignores e-mail addresses, longer handles and plain words', () => {
    for (const body of ['fale com contato@todos.com', '@todosos', '@allison', 'todos digam oi', '@all_bots']) expect(everyone(body), body).toBe(false);
  });
});
