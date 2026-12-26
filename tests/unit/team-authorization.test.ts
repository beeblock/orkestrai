import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthorizationError } from '@beeblock/svelar/auth';
import { Connection } from '@beeblock/svelar/database';
import { Teams } from '@beeblock/svelar/teams';
import {
  CancelTeamInvitationAction,
  InviteTeamMemberAction,
  RemoveTeamMemberAction,
  UpdateTeamAction,
  UpdateTeamMemberRoleAction,
} from '$lib/modules/team/application/actions/TeamActions.js';

const OWNER = '1', ADMIN = '2', MEMBER = '3', OUTSIDER = '4';

describe('team actions authorize the actor against the team they change', () => {
  let teamId: string;
  let invitationId: string;

  beforeAll(async () => {
    Connection.configure({ default: 'sqlite', connections: { sqlite: { driver: 'sqlite', filename: ':memory:' } } });
    await Connection.raw('CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, slug TEXT, owner_id TEXT, personal_team INTEGER, metadata TEXT, created_at TEXT, updated_at TEXT)');
    await Connection.raw('CREATE TABLE team_members (id TEXT PRIMARY KEY, team_id TEXT, user_id TEXT, role TEXT, joined_at TEXT)');
    await Connection.raw('CREATE TABLE team_invitations (id TEXT PRIMARY KEY, team_id TEXT, email TEXT, role TEXT, token TEXT, expires_at TEXT, accepted_at TEXT, created_at TEXT)');
    Teams.configure({ driver: 'database' });
  });

  beforeEach(async () => {
    for (const table of ['team_invitations', 'team_members', 'teams']) await Connection.raw(`DELETE FROM ${table}`);
    teamId = String((await Teams.create({ name: 'Target', ownerId: OWNER })).id);
    await Teams.addMember(teamId, ADMIN, 'admin');
    await Teams.addMember(teamId, MEMBER, 'member');
    await Teams.create({ name: 'Own team', ownerId: OUTSIDER });
    invitationId = String((await Teams.invite(teamId, 'pending@example.com', 'member')).id);
  });

  const attempts = (actorId: string) => [
    () => new InviteTeamMemberAction().run({ actorId, dto: { teamId, email: 'new@example.com', role: 'admin' } }),
    () => new UpdateTeamAction().run({ actorId, dto: { teamId, name: 'Renamed' } }),
    () => new UpdateTeamMemberRoleAction().run({ actorId, dto: { teamId, userId: MEMBER, role: 'admin' } }),
    () => new CancelTeamInvitationAction().run({ actorId, dto: { invitationId } }),
    () => new RemoveTeamMemberAction().run({ actorId, dto: { teamId, userId: MEMBER } }),
  ];

  const state = async () => JSON.stringify([
    await Teams.findById(teamId), await Teams.getMembers(teamId), await Teams.getPendingInvitations(teamId),
  ]);

  it.each([['a member', MEMBER], ['the owner of another team', OUTSIDER], ['an unknown user', '99']])('denies %s without changing anything', async (_label, actorId) => {
    const before = await state();
    for (const attempt of attempts(actorId)) await expect(attempt()).rejects.toBeInstanceOf(AuthorizationError);
    expect(await state()).toBe(before);
  });

  it.each([['owner', OWNER], ['admin', ADMIN]])('lets the team %s manage it', async (_label, actorId) => {
    const [invite, rename, promote, cancel, remove] = attempts(actorId);
    await invite(); await rename(); await promote(); await cancel();
    expect((await Teams.findById(teamId))?.name).toBe('Renamed');
    expect(await Teams.hasRole(teamId, MEMBER, 'admin')).toBe(true);
    expect((await Teams.getPendingInvitations(teamId)).map((item) => item.email)).toEqual(['new@example.com']);
    await remove();
    expect(await Teams.isMember(teamId, MEMBER)).toBe(false);
  });
});
