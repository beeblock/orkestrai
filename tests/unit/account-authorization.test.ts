import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiKeys } from '@beeblock/svelar/api-keys';
import { AuthorizationError } from '@beeblock/svelar/auth';
import { RevokeApiKeyAction } from '$lib/modules/api-keys/application/actions/ApiKeyActions.js';
import { User } from '$lib/modules/auth/domain/models/User.js';
import { load as adminLoad } from '../../src/routes/admin/+page.server';
import { actions as apiKeyActions } from '../../src/routes/dashboard/api-keys/+page.server';
import { superValidate } from 'sveltekit-superforms';

// The package root also imports Svelte client components, which this Node suite cannot load.
vi.mock('sveltekit-superforms', () => ({ superValidate: vi.fn(async () => ({ valid: true, data: {}, errors: {} })) }));

afterEach(() => vi.restoreAllMocks());

describe('the admin page load checks the role without its layout', () => {
  it.each([['a signed-out visitor', null], ['a regular user', { id: 2, role: 'user' }]])('denies %s before querying', async (_label, user) => {
    const query = vi.spyOn(User, 'query').mockImplementation(() => { throw new Error('must not query'); });
    await expect(adminLoad({ locals: { user } } as any)).rejects.toMatchObject({ status: 302, location: '/dashboard' });
    expect(query).not.toHaveBeenCalled();
  });

  it('continues for an admin', async () => {
    vi.spyOn(User, 'query').mockImplementation(() => { throw new Error('reached the query'); });
    await expect(adminLoad({ locals: { user: { id: 1, role: 'admin' } } } as any)).rejects.toThrow('reached the query');
  });
});

describe('API key revocation', () => {
  it('returns HTTP 403 when the form tries to revoke someone else’s key', async () => {
    ApiKeys.configure({ driver: 'memory' });
    const other = await ApiKeys.create({ name: 'other', userId: 2, permissions: ['read'] });
    vi.mocked(superValidate).mockResolvedValueOnce({ valid: true, data: { keyId: other.record.id }, errors: {} } as never);
    const result = await apiKeyActions.revoke!({ locals: { user: { id: 1 } }, request: { formData: async () => new FormData() } } as any);
    expect(result).toMatchObject({ status: 403 });
    expect(await ApiKeys.validate(other.plainTextKey)).not.toBeNull();
  });

  it('only revokes a key of the signed-in user', async () => {
    ApiKeys.configure({ driver: 'memory' });
    const own = await ApiKeys.create({ name: 'own', userId: 1, permissions: ['read'] });
    const other = await ApiKeys.create({ name: 'other', userId: 2, permissions: ['read'] });
    const revoke = (keyId: string) => new RevokeApiKeyAction().run({ userId: 1, dto: { keyId } });

    await expect(revoke(other.record.id)).rejects.toBeInstanceOf(AuthorizationError);
    expect(await ApiKeys.validate(other.plainTextKey)).not.toBeNull();
    await revoke(own.record.id);
    expect(await ApiKeys.validate(own.plainTextKey)).toBeNull();
  });
});
