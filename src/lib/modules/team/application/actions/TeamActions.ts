import { Action } from '@beeblock/svelar/actions';
import { AuthorizationError } from '@beeblock/svelar/auth';
import { Teams } from '@beeblock/svelar/teams';
import type {
  CancelTeamInvitationDto,
  InviteTeamMemberDto,
  RemoveTeamMemberDto,
  UpdateTeamDto,
  UpdateTeamMemberRoleDto,
} from '$lib/modules/team/application/dto/TeamDtos.js';

/** The actor comes from the session. The form only says which team it wants to change. */
export interface TeamActionInput<Dto> {
  actorId: string | number;
  dto: Dto;
}

async function canManage(teamId: string, actorId: string | number): Promise<boolean> {
  return await Teams.hasRole(teamId, actorId, 'owner') || await Teams.hasRole(teamId, actorId, 'admin');
}

async function assertCanManage(teamId: string, actorId: string | number): Promise<void> {
  if (!await canManage(teamId, actorId)) throw new AuthorizationError();
}

/** An invitation ID says nothing about its team, so look for it in the teams the actor manages. */
async function assertCanManageInvitation(invitationId: string, actorId: string | number): Promise<void> {
  for (const team of await Teams.getUserTeams(actorId)) {
    const teamId = String(team.id);
    if (!await canManage(teamId, actorId)) continue;
    if ((await Teams.getPendingInvitations(teamId)).some((invitation) => String(invitation.id) === invitationId)) return;
  }
  throw new AuthorizationError();
}

export class InviteTeamMemberAction extends Action<TeamActionInput<InviteTeamMemberDto>, void> {
  async execute({ actorId, dto }: TeamActionInput<InviteTeamMemberDto>): Promise<void> {
    await assertCanManage(dto.teamId, actorId);
    await Teams.invite(dto.teamId, dto.email, dto.role);
  }
}

export class UpdateTeamAction extends Action<TeamActionInput<UpdateTeamDto>, void> {
  async execute({ actorId, dto }: TeamActionInput<UpdateTeamDto>): Promise<void> {
    await assertCanManage(dto.teamId, actorId);
    await Teams.update(dto.teamId, { name: dto.name });
  }
}

export class UpdateTeamMemberRoleAction extends Action<TeamActionInput<UpdateTeamMemberRoleDto>, void> {
  async execute({ actorId, dto }: TeamActionInput<UpdateTeamMemberRoleDto>): Promise<void> {
    await assertCanManage(dto.teamId, actorId);
    await Teams.updateMemberRole(dto.teamId, dto.userId, dto.role);
  }
}

export class RemoveTeamMemberAction extends Action<TeamActionInput<RemoveTeamMemberDto>, void> {
  async execute({ actorId, dto }: TeamActionInput<RemoveTeamMemberDto>): Promise<void> {
    await assertCanManage(dto.teamId, actorId);
    await Teams.removeMember(dto.teamId, dto.userId);
  }
}

export class CancelTeamInvitationAction extends Action<TeamActionInput<CancelTeamInvitationDto>, void> {
  async execute({ actorId, dto }: TeamActionInput<CancelTeamInvitationDto>): Promise<void> {
    await assertCanManageInvitation(dto.invitationId, actorId);
    await Teams.cancelInvitation(dto.invitationId);
  }
}
