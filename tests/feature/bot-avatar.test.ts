import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { personalBotService } from '$lib/modules/agent-room/application/services/PersonalBotService.js';
import { PersonalBotCommandDto } from '$lib/modules/agent-room/application/dto/PersonalBotCommandDto.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { PRESET_AVATARS, defaultBotAvatar } from '$lib/modules/agent-room/domain/bot-avatar.js';
import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
import type { TerminalNodePayload } from '$lib/modules/agent-room/domain/types.js';

describe('bot faces', () => {
  useSvelarTest({ refreshDatabase: true });
  const roots: string[] = [];
  beforeEach(() => { vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!); });
  afterEach(async () => { agentInboxService.reset(); vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'orkestrai-bot-avatar-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Faces', workingDir: root });
    const command = async (input: unknown) => personalBotService.execute(PersonalBotCommandDto.from(workspace.id, input, null));
    return { workspace, command };
  }

  it('saves the chosen face at creation and falls back to the preset face', async () => {
    const f = await fixture();
    const face = { kind: 'mascot', shape: 'shield', color: 'coral', face: 'visor' } as const;
    const chosen = await f.command({ command: 'create', settings: { title: 'Face', provider: 'claude', presetId: 'support', presetLocale: 'en', avatar: face } }) as PersonalBotSummary;
    expect(chosen.avatar).toEqual(face);
    expect(((await workspaceRepository.getNode(chosen.id))!.payload as TerminalNodePayload).botAvatar).toEqual(face);
    const preset = await f.command({ command: 'create', settings: { title: 'Preset', provider: 'claude', presetId: 'sales', presetLocale: 'en' } }) as PersonalBotSummary;
    expect(preset.avatar).toEqual(PRESET_AVATARS.sales);
    const plain = await f.command({ command: 'create', settings: { title: 'Plain', instructions: 'Help', provider: 'claude' } }) as PersonalBotSummary;
    expect(plain.avatar).toEqual(defaultBotAvatar(plain.id));
  });

  it('changes only the face on update and keeps the bot running configuration', async () => {
    const f = await fixture();
    const bot = await f.command({ command: 'create', settings: { title: 'Helper', instructions: 'Help', provider: 'claude' } }) as PersonalBotSummary;
    const before = (await workspaceRepository.getNode(bot.id))!.payload as TerminalNodePayload;
    const picture = { kind: 'image', shape: 'squircle', path: '.orkestrai/attachments/0193-face.png' } as const;
    const updated = await f.command({ command: 'update', nodeId: bot.id, settings: { avatar: picture } }) as PersonalBotSummary;
    expect(updated.avatar).toEqual(picture);
    const after = (await workspaceRepository.getNode(bot.id))!.payload as TerminalNodePayload;
    expect({ ...after, botAvatar: undefined }).toEqual({ ...before, botAvatar: undefined });
    await expect(f.command({ command: 'update', nodeId: bot.id, settings: { avatar: { kind: 'image', shape: 'circle', path: '../../etc/passwd.png' } } })).rejects.toThrow();
    expect(((await workspaceRepository.getNode(bot.id))!.payload as TerminalNodePayload).botAvatar).toEqual(picture);
  });
});
