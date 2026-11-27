import type { WorkspaceExecutionRuntime } from '../../domain/types.js';
import type { StructuredAgentProcess } from '../../infrastructure/pty/StructuredAgentProcess.ts';

export type StructuredAgentOptions = {
  workspaceId?: string;
  nodeId?: string;
  cwd: string;
  hostCwd: string;
  workspaceRoot: string;
  runtime: WorkspaceExecutionRuntime;
  env: Record<string, string>;
  model?: string | null;
  effort?: string | null;
  instructions: string;
  /** Use the bot's conversational identity rather than a coding-assistant preset. */
  personalBot?: boolean;
  /** Server-only refresh of a personal bot's owner rules/persona/reference data. */
  loadOwnerInstructions?: () => Promise<string>;
  /** Fresh per-turn settings; public turns must never load private instructions. */
  loadModelSettings?: () => Promise<{ model: string | null; effort: string | null }>;
  loadOwnerConfiguration?: () => Promise<{ instructions: string; model: string | null; effort: string | null }>;
  launchArgs: string[];
  bridgeMcp: { command: string; args: string[]; env?: Record<string, string> };
  /** Issued only by the public bot boundary, never deserialized from a request. */
  publicWorker?: { serverName: string; webSearch?: boolean; codexCatalog?: string; disabledServers?: string[]; disabledFeatures?: string[] };
  session: (conversationKey: string) => string | null;
  saveSession: (conversationKey: string, sessionId: string) => Promise<void>;
};

export type StructuredAgentFactory = (options: StructuredAgentOptions) => StructuredAgentProcess;
