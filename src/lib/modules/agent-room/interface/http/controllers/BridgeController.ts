import { ReadBridgeMessageDTO } from '../../../application/dto/ReadBridgeMessageDTO.js';
import { ReadBridgeMessageAction } from '../../../application/actions/ReadBridgeMessageAction.js';
import { ReadBridgeMessageRequest } from '../requests/ReadBridgeMessageRequest.js';
import { MarkAttentionReadRequest } from '../requests/MarkAttentionReadRequest.js';
import { MarkAttentionReadDto } from '../../../application/dto/MarkAttentionReadDto.js';
import { markAttentionReadAction } from '../../../application/actions/MarkAttentionReadAction.js';
import { instrumentCodeGraphController, setCodeGraphQuerySnapshot } from '../../../infrastructure/code-graph/CodeGraphQueryMetrics.js';
import { codeGraphMetricsService } from '../../../application/services/CodeGraphMetricsService.js';
import { ChangeTerminalProviderDto } from '../../../application/dto/WorkspaceDtos.js';
import { SwitchAgentProfileRequest } from '../requests/SwitchAgentProfileRequest.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { providerProfileService } from '$lib/modules/agent-room/application/services/ProviderProfileService.js';
import { adventureService } from '../../../application/services/AdventureService.js';
import { AdventureError } from '../../../domain/adventure/engine.js';
import { bridgeAdventureActionSchema } from '../../../contracts/schemas/adventure.schema.js';
import { attentionService } from '$lib/modules/agent-room/application/services/AttentionService.js';
import { TOOL_DRAFT_ATTENTION_SOURCE } from '$lib/modules/agent-room/application/services/AgentWorkspaceToolService.js';
import { BridgeChannelPostRequest } from '../requests/BridgeChannelPostRequest.js';
import { BridgeAskOwnerRequest } from '../requests/BridgeAskOwnerRequest.js';
import { BridgeCloseQuestionRequest } from '../requests/BridgeCloseQuestionRequest.js';
import { BridgeEscalateQuestionRequest } from '../requests/BridgeEscalateQuestionRequest.js';
import { Controller } from '@beeblock/svelar/routing';
import { personalBotService } from '../../../application/services/PersonalBotService.js';
import { PersonalBotCommandDto } from '../../../application/dto/PersonalBotCommandDto.js';
import { workspaceProjectContext } from '$lib/modules/agent-room/domain/runtime.js';
import { AutonomyGatePendingError, autonomyPolicyService } from '$lib/modules/agent-room/application/services/AutonomyPolicyService.js';
import { computerObservationService } from '$lib/modules/agent-room/application/services/ComputerObservationService.js';
import { bridgeService } from '$lib/modules/agent-room/application/services/BridgeService.js';
import { roleService } from '$lib/modules/agent-room/application/services/RoleService.js';
import { taskBoardService } from '$lib/modules/agent-room/application/services/TaskBoardService.js';
import { boardColumnService } from '$lib/modules/agent-room/application/services/BoardColumnService.js';
import { floorService } from '$lib/modules/agent-room/application/services/FloorService.js';
import { cleanupFloorsSchema } from '$lib/modules/agent-room/contracts/schemas/floorSchemas.js';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { workspaceFileForTerminal } from '$lib/modules/agent-room/infrastructure/WslRuntime.js';
import type { TerminalNodePayload } from '$lib/modules/agent-room/domain/types.js';
import { filesystemService } from '$lib/modules/agent-room/application/services/FilesystemService.js';
import { OpenWorkspaceFolderRequest } from '$lib/modules/agent-room/interface/http/requests/OpenWorkspaceFolderRequest.js';
import { OpenWorkspaceFolderDto } from '$lib/modules/agent-room/application/dto/OpenWorkspaceFolderDto.js';
import { bridgeHeavyAcquireSchema, bridgeHeavyHeartbeatSchema, bridgeInboxQuerySchema, bridgeTaskQuerySchema } from '$lib/modules/agent-room/contracts/schemas/bridgeSchemas.js';
import { heavyRunService } from '$lib/modules/agent-room/application/services/HeavyRunService.js';
import { orchestrationStatsService } from '$lib/modules/agent-room/application/services/OrchestrationStatsService.js';
import { bridgeDesignApplySchema, bridgeFigmaSelectionSchema, bridgeReassignSchema, bridgeRoleEditSchema, bridgeRoleWriteSchema, bridgeFloorCreateSchema, bridgeFloorLandSchema, bridgeNoteCreateSchema } from '$lib/modules/agent-room/contracts/schemas/bridgeSchemas.js';
import { bridgeBoardTaskSchema, bridgeBoardTaskUpdateSchema } from '$lib/modules/agent-room/contracts/schemas/taskSchemas.js';
import { managedPortalService, savePortalScreenshot } from '$lib/modules/agent-room/application/services/ManagedPortalService.js';
import { managedPortalCommandSchema } from '$lib/modules/agent-room/contracts/schemas/managed-portal.schema.js';
import { usageService } from '$lib/modules/agent-room/application/services/UsageService.js';
import { deviceService } from '$lib/modules/agent-room/application/services/DeviceService.js';
import { ExecuteDeviceCommandAction } from '$lib/modules/agent-room/application/actions/ExecuteDeviceCommandAction.js';
import { ExecuteDeviceCommandDto } from '$lib/modules/agent-room/application/dto/ExecuteDeviceCommandDto.js';
import { buildUsageRoutingReport } from '$lib/modules/agent-room/domain/usage-routing.js';
import { z } from 'zod/v3';
import {
  BridgeAskRequest,
  BridgeReplyRequest,
  BridgeConnectRequest,
  BridgeDismissRequest,
  BridgeRecruitRequest,
  BridgeNoteEditRequest,
  BridgeNoteWriteRequest,
  BridgeNotifyRequest,
  BridgeActivityRequest,
} from '$lib/modules/agent-room/interface/http/requests/BridgeRequests.js';
import { DeviceCommandRequest } from '$lib/modules/agent-room/interface/http/requests/DeviceCommandRequest.js';
import { ApplyDesignOperationsDto } from '$lib/modules/agent-room/application/dto/DesignDtos.js';
import { DesignRevisionConflictError, designDocumentService } from '$lib/modules/agent-room/application/services/DesignDocumentService.js';
import { designFigmaService } from '$lib/modules/agent-room/application/services/DesignFigmaService.js';
import { ApplyDesignFigmaSyncDto, ImportDesignFigmaDto, InspectDesignFigmaDto, PreviewDesignFigmaSyncDto } from '$lib/modules/agent-room/application/dto/DesignFigmaDtos.js';
import { acknowledgeDesignFigmaPushSchema, applyDesignFigmaSyncSchema, importDesignFigmaSchema, inspectDesignFigmaSchema, previewDesignFigmaSyncSchema } from '$lib/modules/agent-room/contracts/schemas/designFigmaSchemas.js';
import { bridgeApplyDesignDeliverySchema, bridgeImportDesignMarkupSchema, previewDesignDeliverySchema } from '$lib/modules/agent-room/contracts/schemas/design-delivery.schema.js';
import { designDeliveryService } from '$lib/modules/agent-room/application/services/DesignDeliveryService.js';
import { DesignLeaseConflictError } from '$lib/modules/agent-room/application/services/DesignCollaborationService.js';
import { auditDesignDocument } from '$lib/modules/agent-room/domain/design-quality.js';
import { createDesignTemplate, designTemplateIds } from '$lib/modules/agent-room/domain/design-templates.js';
import { uuidv7 } from '@beeblock/svelar/support';
import { isDesignExplorationPayload, isDesignExplorationStalled } from '$lib/modules/agent-room/domain/design-exploration.js';
import { ApiClientFingerprintConflictError, apiClientService } from '$lib/modules/agent-room/application/services/ApiClientService.js';
import { CreateAgentApiClientRequest, ExecuteAgentApiClientRunnerRequest, ExecuteSavedApiClientRequest, ExportAgentApiClientRequest, ImportAgentApiClientRequest, ReplaceAgentApiClientRequest, SyncAgentApiClientRequest } from '$lib/modules/agent-room/interface/http/requests/ApiClientRequests.js';
import { CreateAgentApiClientDto, ExecuteAgentApiClientRunnerDto, ExecuteSavedApiClientRequestDto, ExportAgentApiClientDto, ImportAgentApiClientDto, ReplaceAgentApiClientDto, SyncAgentApiClientDto } from '$lib/modules/agent-room/application/dto/ApiClientDtos.js';
import { ExecuteSavedApiClientRequestAction } from '$lib/modules/agent-room/application/actions/ExecuteSavedApiClientRequestAction.js';
import { apiClientSyncService } from '$lib/modules/agent-room/application/services/ApiClientSyncService.js';
import { workspaceMemoryService, WorkspaceMemoryConflictError } from '$lib/modules/agent-room/application/services/WorkspaceMemoryService.js';
import { saveWorkspaceMemorySchema, reviseWorkspaceMemorySchema } from '$lib/modules/agent-room/contracts/schemas/workspace-memory.schema.js';
import { contributeHuddleTurnSchema } from '$lib/modules/agent-room/contracts/schemas/huddle.schema.js';
import { ContributeHuddleTurnDto } from '$lib/modules/agent-room/application/dto/HuddleDtos.js';
import { huddleService } from '$lib/modules/agent-room/application/services/HuddleService.js';
import { ImageWorkflowError, imageWorkflowService } from '$lib/modules/agent-room/application/services/ImageWorkflowService.js';
import { imageWorkflowReadQuerySchema } from '$lib/modules/agent-room/contracts/schemas/imageWorkflowSchemas.js';
import { AddImageWorkflowReferenceAction, CompleteImageWorkflowAction, ConnectImageWorkflowNodeAction, CreateImageWorkflowAction, DisconnectImageWorkflowNodeAction, FailImageWorkflowAction, RunSavedImageWorkflowAction, UpdateImageWorkflowAction, ValidateImageWorkflowOutputAction } from '$lib/modules/agent-room/application/actions/RunImageWorkflowAction.js';
import { AddImageWorkflowReferenceDto, CompleteImageWorkflowDto, ConnectImageWorkflowNodeDto, CreateImageWorkflowDto, FailImageWorkflowDto, UpdateImageWorkflowDto, ValidateImageWorkflowOutputDto } from '$lib/modules/agent-room/application/dto/ImageWorkflowDtos.js';
import { AddImageWorkflowReferenceRequest, BridgeRunImageWorkflowRequest, CompleteImageWorkflowRequest, ConnectImageWorkflowNodeRequest, CreateImageWorkflowRequest, FailImageWorkflowRequest, ImageWorkflowActorRequest, UpdateImageWorkflowRequest, ValidateImageWorkflowOutputRequest } from '$lib/modules/agent-room/interface/http/requests/ImageWorkflowRequests.js';
import { CodeGraphAccessError, CodeGraphPreparingError, codeGraphIndexService } from '$lib/modules/agent-room/application/services/CodeGraphIndexService.js';
import { codeGraphChangeSchema, codeGraphCompareSchema, codeGraphContextSchema, codeGraphContractSchema, codeGraphEvidenceImportSchema, codeGraphEvidenceSnapshotSchema, codeGraphHandoffSchema, codeGraphIndexSchema, codeGraphInvestigationCreateSchema, codeGraphInvestigationUpdateSchema, codeGraphLocateSchema, codeGraphQualitySchema, codeGraphRevisionsSchema, codeGraphSearchSchema, codeGraphSemanticActionSchema, codeGraphSemanticSearchSchema, codeGraphTraversalSchema } from '$lib/modules/agent-room/contracts/schemas/codeGraphSchemas.js';
import { indexCodeGraphAction } from '$lib/modules/agent-room/application/actions/IndexCodeGraphAction.js';
import { IndexCodeGraphDto } from '$lib/modules/agent-room/application/dto/CodeGraphDto.js';
import { codeGraphChangeIntelligenceService } from '$lib/modules/agent-room/application/services/CodeGraphChangeIntelligenceService.js';
import { codeGraphHandoffService } from '$lib/modules/agent-room/application/services/CodeGraphHandoffService.js';
import { codeGraphContractService } from '$lib/modules/agent-room/application/services/CodeGraphContractService.js';
import { codeGraphQualityService } from '$lib/modules/agent-room/application/services/CodeGraphQualityService.js';
import { CodeGraphSemanticPreparingError, codeGraphSemanticService } from '$lib/modules/agent-room/application/services/CodeGraphSemanticService.js';
import { codeGraphRuntimeEvidenceService } from '$lib/modules/agent-room/application/services/CodeGraphRuntimeEvidenceService.js';
import { codeGraphOperationsService } from '$lib/modules/agent-room/application/services/CodeGraphOperationsService.js';
import { codeGraphInvestigationRepository } from '$lib/modules/agent-room/infrastructure/repositories/CodeGraphInvestigationRepository.js';
import { executeGitOperationSchema, gitOperationInputSchema } from '$lib/modules/agent-room/contracts/schemas/fsSchemas.js';
import { gitService } from '$lib/modules/agent-room/application/services/GitService.js';
import { controlCenterService } from '$lib/modules/agent-room/application/services/ControlCenterService.js';
import { ptySessionManager } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.js';
import { automationIntegrationService } from '$lib/modules/agent-room/application/services/AutomationIntegrationService.js';
import { BridgeAutomationCommandRequest } from '../requests/BridgeAutomationCommandRequest.js';
import { ExecuteBridgeAutomationAction } from '../../../application/actions/ExecuteBridgeAutomationAction.js';
import { integrationExecutionService } from '$lib/modules/agent-room/application/services/IntegrationExecutionService.js';
import { integrationExecutionSchema, integrationEventsQuerySchema } from '$lib/modules/agent-room/contracts/schemas/integration.schema.js';
import { bridgeComputerCommandSchema } from '$lib/modules/agent-room/contracts/schemas/computer.schema.js';
import { computerService } from '$lib/modules/agent-room/application/services/ComputerService.js';
import { secretRefService } from '$lib/modules/agent-room/application/services/SecretRefService.js';
import { agentWorkspaceToolService, toolExecutionService } from '$lib/modules/agent-room/application/services/AgentWorkspaceToolService.js';
import { createWorkspaceToolSchema, executeWorkspaceToolSchema, updateWorkspaceToolSchema } from '$lib/modules/agent-room/contracts/schemas/agent-workspace-tool.schema.js';
import { BridgeCanvasCommandRequest } from '../requests/BridgeCanvasCommandRequest.js';
import { bridgeCanvasListSchema } from '../../../contracts/schemas/bridge-canvas.schema.js';
import { bridgeCanvasService } from '../../../application/services/BridgeCanvasService.js';
import { planNodeService } from '../../../application/services/PlanNodeService.js';
import { bridgeCalendarOperationsSchema, bridgeChecklistOperationsSchema } from '../../../contracts/schemas/planNodeSchemas.js';

/**
 * Endpoints consumidos pela CLI `orkestrai` (autenticacao por token de
 * workspace, sem CSRF — ver hooks.server.ts csrfExcludePaths).
 */
export class BridgeController extends Controller {
  async bots(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = this.terminalAgent(event, workspace.id);
      if (!actor) return this.json({ error: 'BOT_AGENT_IDENTITY_REQUIRED' }, 403);
      if (event.request.method === 'GET') return this.json({ data: await personalBotService.list(workspace.id) });
      const raw = z.object({ taskId: z.string().uuid().optional(), input: z.unknown() }).strict().parse(await event.request.json());
      const dto = PersonalBotCommandDto.from(workspace.id, raw.input, actor, raw.taskId ?? null);
      // `export` is a read of what bot_list already returns (sanitized); `import` creates a bot and keeps the task gate.
      // Knowledge list/search are reads; add/remove/reprocess keep the task gate.
      // Read-only service desk/usage reads need no task; agents receive them redacted.
      // A bot's own memory is conversational: the bot itself searches, saves and forgets without a task.
      // chat_targets/chat_send are authorized by the owner's current request, not by a card.
      if (!['group_post', 'group_send', 'preset_list', 'owner_senders', 'notify', 'notification_status', 'workflow_list', 'workflow_start', 'chat_targets', 'chat_send', 'export', 'knowledge_list', 'knowledge_search', 'service_requests', 'service_request', 'usage', 'memory_search', 'memory_save', 'memory_forget'].includes(dto.input.command)) {
        const task = raw.taskId ? await taskBoardService.readOptional(workspace.id, raw.taskId) : null;
        if (!task || task.assigneeNodeId !== actor || task.status !== 'doing') return this.json({ error: 'BOT_ASSIGNED_TASK_REQUIRED' }, 403);
      }
      return this.json({ data: await personalBotService.execute(dto) });
    } catch (error) { return this.errorResponse(error, 'PERSONAL_BOT_FAILED'); }
  }
  constructor() {
    super();
    instrumentCodeGraphController(this, 'agent', ['codeGraphSearch', 'codeGraphSymbol', 'codeGraphGraph', 'codeGraphChanges', 'codeGraphContracts', 'codeGraphQuality', 'codeGraphSemantic', 'codeGraphEvidence', 'codeGraphContext', 'codeGraphOperations', 'codeGraphExplain', 'codeGraphLocate', 'codeGraphRevisions', 'codeGraphCompare']);
  }

  async canvasList(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const query = bridgeCanvasListSchema.parse(Object.fromEntries(event.url.searchParams));
      return this.json({ data: await bridgeCanvasService.list(workspace.id, query) });
    } catch (error) { return this.errorResponse(error, 'Failed to read the canvas.'); }
  }

  async canvasCommand(event: any) {
    try {
      const dto = await BridgeCanvasCommandRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveAgentActor(workspace.id, dto.request.from);
      if (ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? '')) !== actor) {
        throw new Error('Canvas actions require the active terminal identity.');
      }
      const task = (await taskBoardService.list(workspace.id)).find(item => item.id === dto.request.taskId);
      if (!task || task.assigneeNodeId !== actor || ['todo', 'done'].includes(task.status)) throw new Error('Canvas actions require an active task assigned to this agent.');
      const data = await bridgeCanvasService.execute(workspace.id, actor, dto);
      await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: actor, taskId: task.id,
        state: 'working', action: `canvas:${dto.request.input.command}`, category: 'workflow', verb: 'updated' });
      return this.json({ data });
    } catch (error) { return this.errorResponse(error, 'Failed to operate the canvas.'); }
  }

  async listAgents(event: any) {
    try {
      const token = this.requireToken(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      const agents = await bridgeService.listAgents(workspace.id);
      const agentNodeId = String(event.url.searchParams.get('agentNodeId') ?? '');
      const notes = await bridgeService.notesForAgent(workspace.id, agentNodeId).catch(() => [] as string[]);
      const portals = await bridgeService.listPortals(workspace.id, agentNodeId || null);
      const designs = agentNodeId
        ? await bridgeService.designsForAgent(workspace.id, agentNodeId).catch(() => [] as Array<{ id: string; title: string }>)
        : [];
      const isGitRepository = await gitService.isRepository(workspace.id);
      const repositories = workspace.repositoryRoots.map(({ alias }) => ({ alias, reference: `@${alias}` }));
      return this.json({ data: {
        workspace: {
          ...workspaceProjectContext(workspace),
          codeIntelligenceMode: workspace.codeIntelligenceMode,
          repository: {
            reference: '.',
            primary: true,
            isGit: isGitRepository,
            runtimeKind: workspace.runtimeKind,
            ...(workspace.runtimeKind === 'wsl' && workspace.wslDistribution
              ? { wslDistribution: workspace.wslDistribution }
              : {}),
          },
        },
        repositories,
        agents,
        notes,
        portals,
        designs,
      } });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao listar agentes.', 401);
    }
  }

  async usage(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const nodes = await workspaceRepository.listNodes(workspace.id);
      const policy = nodes.find((node) => node.type === 'usage')?.payload ?? undefined;
      return this.json({ data: buildUsageRoutingReport(await usageService.getAll(false), policy) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao consultar uso dos providers.', 401);
    }
  }

  async integrations(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: {
        integrations: await automationIntegrationService.list(workspace.id),
        catalog: automationIntegrationService.catalog(),
      } });
    } catch (error) {
      return this.errorResponse(error, 'Failed to list connected accounts.', 401);
    }
  }

  async integrationEvents(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const query = integrationEventsQuerySchema.parse(Object.fromEntries(event.url.searchParams));
      return this.json({ data: await integrationExecutionService.listEvents(workspace.id, query.limit, query.integrationId) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to list integration activity.', 401);
    }
  }

  async executeIntegration(event: any) {
    try {
      const input = integrationExecutionSchema.parse(await event.request.json());
      if (!input.from || !input.taskId || !input.idempotencyKey) {
        throw new Error('Agent integration actions require identity, an active task, and an idempotency key.');
      }
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveAgentActor(workspace.id, input.from);
      const authenticatedActor = ptySessionManager.resolveBridgeAgent(
        workspace.id,
        String(event.request.headers.get('x-orkestrai-agent-token') ?? ''),
      );
      if (!authenticatedActor || authenticatedActor !== actor) {
        throw new Error('Integration actions require the active terminal identity of the assigned agent.');
      }
      const task = (await taskBoardService.list(workspace.id)).find((candidate) => candidate.id === input.taskId);
      if (!task || task.assigneeNodeId !== actor || task.status === 'done') {
        throw new Error('Integration actions require an active task assigned to this agent.');
      }
      const result = await integrationExecutionService.execute(workspace.id, input, { actorType: 'agent', actorId: actor });
      await controlCenterService.recordActivity({
        workspaceId: workspace.id,
        nodeId: actor,
        state: 'working',
        action: `integration:${input.action}`,
        taskId: input.taskId,
        metadata: { integrationId: input.integrationId, action: input.action, eventId: result.eventId },
        category: 'workflow',
        verb: 'executed',
        objectType: 'integration',
        objectId: input.integrationId,
        objectTitle: input.action,
        severity: 'info',
        correlationId: input.idempotencyKey,
        sourceType: 'integration-sdk',
        sourceId: String(result.eventId ?? input.integrationId),
      });
      return this.json({ data: result });
    } catch (error) {
      return this.errorResponse(error, 'Failed to execute the integration action.');
    }
  }

  async tools(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      return this.json({ data: { tools: await agentWorkspaceToolService.list(workspace.id), runs: await toolExecutionService.listRuns(workspace.id), authoring: await agentWorkspaceToolService.authoringReference(workspace.id, actor ?? null) } });
    } catch (error) {
      return this.errorResponse(error, 'Failed to list workspace tools.', 401);
    }
  }

  async toolAction(event: any) {
    try {
      const body = z.object({
        operation: z.enum(['propose', 'update', 'execute']),
        from: z.string().trim().min(1).max(120),
        taskId: z.string().uuid(),
        toolId: z.string().uuid().optional(),
        input: z.unknown(),
      }).strict().parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveAgentActor(workspace.id, body.from);
      const authenticatedActor = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      if (!authenticatedActor || authenticatedActor !== actor) throw new Error('Tool actions require the active terminal identity of the assigned agent.');
      const task = (await taskBoardService.list(workspace.id)).find((candidate) => candidate.id === body.taskId);
      if (!task || task.assigneeNodeId !== actor || task.status === 'done') throw new Error('Tool actions require an active task assigned to this agent.');
      let result: unknown;
      if (body.operation === 'propose') {
        const input = createWorkspaceToolSchema.omit({ actor: true }).parse(body.input);
        result = await agentWorkspaceToolService.create(workspace.id, { ...input, nodeId: actor, actor: { type: 'agent', id: actor } });
      } else if (body.operation === 'update') {
        if (!body.toolId) throw new Error('Tool id is required.');
        const input = updateWorkspaceToolSchema.omit({ actor: true }).parse(body.input);
        result = await agentWorkspaceToolService.update(workspace.id, body.toolId, { ...input, actor: { type: 'agent', id: actor } });
      } else {
        if (!body.toolId) throw new Error('Tool id is required.');
        const input = executeWorkspaceToolSchema.omit({ actor: true, automationRunId: true }).parse(body.input);
        result = await toolExecutionService.execute(workspace.id, body.toolId, { ...input, actor: { type: 'agent', id: actor }, automationRunId: null });
      }
      const proposed = result as { id?: string; name?: string; description?: string; status?: string } | null;
      if (body.operation !== 'execute' && proposed?.id && proposed.status === 'draft') {
        await attentionService.raise({
          workspaceId: workspace.id, nodeId: actor, taskId: body.taskId, category: 'workflow', severity: 'info',
          title: proposed.name ?? 'Tool', body: proposed.description?.slice(0, 500) || null,
          sourceType: TOOL_DRAFT_ATTENTION_SOURCE, sourceId: proposed.id, correlationId: `${TOOL_DRAFT_ATTENTION_SOURCE}:${proposed.id}`,
          action: { target: 'node', decision: 'tool', toolId: proposed.id },
        }).catch(() => undefined);
      }
      await controlCenterService.recordActivity({
        workspaceId: workspace.id, nodeId: actor, state: 'working', action: `tool:${body.operation}`,
        taskId: body.taskId, metadata: { toolId: body.toolId ?? (result as { id?: string })?.id ?? null },
        category: 'workflow', verb: body.operation === 'execute' ? 'executed' : 'proposed',
        objectType: 'workspace-tool', objectId: body.toolId ?? (result as { id?: string })?.id ?? null,
        objectTitle: body.operation, severity: 'info', correlationId: body.operation === 'execute' ? String((body.input as { idempotencyKey?: string })?.idempotencyKey ?? '') : undefined,
        sourceType: 'tool-workshop', sourceId: body.toolId ?? (result as { id?: string })?.id ?? body.taskId,
      });
      return this.json({ data: result });
    } catch (error) {
      return this.errorResponse(error, 'Failed to use the workspace tool.');
    }
  }

  async gitWorkspace(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await gitService.workspaceSnapshot(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to load the Git workspace.', 401);
    }
  }

  async gitPreview(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const input = gitOperationInputSchema.parse(await event.request.json());
      return this.json({ data: await gitService.previewOperation(workspace.id, input) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to preview the Git operation.');
    }
  }

  async gitExecute(event: any) {
    try {
      const body = z.object({
        ...executeGitOperationSchema.shape,
        from: z.string().trim().min(1).max(120),
        taskId: z.string().uuid(),
      }).parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveAgentActor(workspace.id, body.from);
      const authenticatedActor = ptySessionManager.resolveBridgeAgent(
        workspace.id,
        String(event.request.headers.get('x-orkestrai-agent-token') ?? ''),
      );
      if (!authenticatedActor || authenticatedActor !== actor) {
        throw new Error('Git mutations require the active terminal identity of the assigned agent.');
      }
      const task = (await taskBoardService.list(workspace.id)).find((candidate) => candidate.id === body.taskId);
      if (!task || task.assigneeNodeId !== actor || task.status === 'done') {
        throw new Error('Git mutations require an active task assigned to this agent.');
      }
      const { from: _from, taskId, ...operation } = body;
      const result = await gitService.executeOperation(workspace.id, operation);
      await controlCenterService.recordActivity({
        workspaceId: workspace.id,
        nodeId: actor,
        state: 'working',
        action: `git:${operation.operation}`,
        taskId,
        metadata: { operation: operation.operation },
        category: 'git',
        verb: 'executed',
        objectType: 'repository',
        objectId: workspace.id,
        objectTitle: workspace.name,
        severity: 'info',
        correlationId: `git:${taskId}`,
        sourceType: 'git-client',
        sourceId: operation.operation,
      });
      return this.json({ data: result });
    } catch (error) {
      return this.errorResponse(error, 'Failed to execute the Git operation.');
    }
  }

  async codeGraphMetrics(event: any) {
    try {
      const workspace = await this.resolveCodeGraphWorkspace(event, false);
      return this.json({ data: await codeGraphMetricsService.snapshot(workspace.id) });
    } catch (error) { return this.errorResponse(error, 'Failed to load graph metrics.'); }
  }

  async codeGraphStatus(event: any) {
    try {
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphIndexService.status(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to load the code graph.', 401);
    }
  }

  async codeGraphIndex(event: any) {
    try {
      const input = codeGraphIndexSchema.parse(await event.request.json().catch(() => ({})));
      const workspace = await this.resolveCodeGraphWorkspace(event, false);
      return this.json({ data: await indexCodeGraphAction.execute(IndexCodeGraphDto.from(workspace.id, input)) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to index the workspace code.');
    }
  }

  async codeGraphSearch(event: any) {
    try {
      const input = codeGraphSearchSchema.parse(Object.fromEntries(event.url.searchParams));
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphIndexService.search(workspace.id, {
        query: input.q,
        projectId: input.projectId,
        kinds: input.kinds,
        limit: input.limit,
      }) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to search the code graph.');
    }
  }

  async codeGraphSymbol(event: any) {
    try {
      const workspace = await this.resolveCodeGraphWorkspace(event);
      const data = await codeGraphIndexService.symbol(workspace.id, event.params.symbolId);
      return data ? this.json({ data }) : this.json({ error: 'Code graph symbol not found.' }, 404);
    } catch (error) {
      return this.errorResponse(error, 'Failed to load the code graph symbol.');
    }
  }

  async codeGraphGraph(event: any) {
    try {
      const input = codeGraphTraversalSchema.parse(Object.fromEntries(event.url.searchParams));
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphIndexService.subgraph(workspace.id, {
        symbolId: event.params.symbolId,
        direction: input.direction,
        kinds: input.kinds,
        depth: input.depth,
        limit: input.limit,
      }) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to traverse the code graph.');
    }
  }

  async codeGraphChanges(event: any) {
    try {
      const input = codeGraphChangeSchema.parse(Object.fromEntries(event.url.searchParams));
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphChangeIntelligenceService.analyze(workspace.id, input) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to analyze code changes.');
    }
  }

  async codeGraphHandoff(event: any) {
    try {
      const input = codeGraphHandoffSchema.parse(await event.request.json());
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphHandoffService.create(workspace.id, input, 'agent') }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Failed to create the code intelligence handoff.');
    }
  }

  async codeGraphContracts(event: any) {
    try {
      const input = codeGraphContractSchema.parse(Object.fromEntries(event.url.searchParams));
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphContractService.analyze(workspace.id, input) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to analyze API contracts.');
    }
  }

  async codeGraphQuality(event: any) {
    try {
      const input = codeGraphQualitySchema.parse(Object.fromEntries(event.url.searchParams));
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphQualityService.analyze(workspace.id, input) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to analyze code quality.');
    }
  }

  async codeGraphSemantic(event: any) {
    try {
      const workspace = await this.resolveCodeGraphWorkspace(event);
      const query = event.url.searchParams.get('q');
      if (!query) return this.json({ data: await codeGraphSemanticService.ensureFresh(workspace.id, false) });
      const input = codeGraphSemanticSearchSchema.parse(Object.fromEntries(event.url.searchParams));
      return this.json({ data: await codeGraphSemanticService.search(workspace.id, {
        query: input.q,
        projectId: input.projectId,
        kinds: input.kinds,
        limit: input.limit,
      }) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to use the semantic code index.');
    }
  }

  async codeGraphSemanticUpdate(event: any) {
    try {
      const input = codeGraphSemanticActionSchema.parse(await event.request.json());
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: input.action === 'build'
        ? await codeGraphSemanticService.build(workspace.id)
        : await codeGraphSemanticService.clear(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to update the semantic code index.');
    }
  }

  async codeGraphEvidence(event: any) {
    try {
      const input = codeGraphEvidenceSnapshotSchema.parse(Object.fromEntries(event.url.searchParams));
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphRuntimeEvidenceService.snapshot(workspace.id, input.limit) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to load runtime evidence.');
    }
  }

  async codeGraphEvidenceImport(event: any) {
    try {
      const input = codeGraphEvidenceImportSchema.parse(await event.request.json());
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphRuntimeEvidenceService.import(workspace.id, input) }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Failed to import runtime evidence.');
    }
  }

  async codeGraphContext(event: any) {
    try {
      const input = codeGraphContextSchema.parse(await event.request.json());
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphOperationsService.context(workspace.id, input) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to build the bounded code context.');
    }
  }

  async codeGraphOperations(event: any) {
    try {
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphOperationsService.operations(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to load the operational code graph.');
    }
  }

  async codeGraphExplain(event: any) {
    try {
      const workspace = await this.resolveCodeGraphWorkspace(event);
      const data = await codeGraphOperationsService.explain(workspace.id, event.params.edgeId);
      return data ? this.json({ data }) : this.json({ error: 'Code graph relationship not found.' }, 404);
    } catch (error) {
      return this.errorResponse(error, 'Failed to explain the code relationship.');
    }
  }

  async codeGraphLocate(event: any) {
    try {
      const input = codeGraphLocateSchema.parse(Object.fromEntries(event.url.searchParams));
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphOperationsService.locate(workspace.id, input.path, input.line) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to locate the editor symbol.');
    }
  }

  async codeGraphRevisions(event: any) {
    try {
      const input = codeGraphRevisionsSchema.parse(Object.fromEntries(event.url.searchParams));
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphIndexService.revisions(workspace.id, input.projectId, input.limit) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to load code graph revisions.');
    }
  }

  async codeGraphCompare(event: any) {
    try {
      const input = codeGraphCompareSchema.parse(Object.fromEntries(event.url.searchParams));
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphOperationsService.compare(workspace.id, input.projectId, input.from, input.to) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to compare code graph revisions.');
    }
  }

  async codeGraphInvestigations(event: any) {
    try {
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphInvestigationRepository.list(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to load saved code investigations.');
    }
  }

  async codeGraphInvestigation(event: any) {
    try {
      const workspace = await this.resolveCodeGraphWorkspace(event);
      const data = await codeGraphInvestigationRepository.get(workspace.id, event.params.investigationId);
      return data ? this.json({ data }) : this.json({ error: 'Saved investigation not found.' }, 404);
    } catch (error) {
      return this.errorResponse(error, 'Failed to load the saved code investigation.');
    }
  }

  async codeGraphInvestigationCreate(event: any) {
    try {
      const input = codeGraphInvestigationCreateSchema.parse(await event.request.json());
      const workspace = await this.resolveCodeGraphWorkspace(event);
      return this.json({ data: await codeGraphInvestigationRepository.create(workspace.id, { ...input, createdBy: 'agent' }) }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Failed to save the code investigation.');
    }
  }

  async codeGraphInvestigationUpdate(event: any) {
    try {
      const input = codeGraphInvestigationUpdateSchema.parse(await event.request.json());
      const workspace = await this.resolveCodeGraphWorkspace(event);
      const data = await codeGraphInvestigationRepository.update(workspace.id, event.params.investigationId, input);
      return data ? this.json({ data }) : this.json({ error: 'Saved investigation not found.' }, 404);
    } catch (error) {
      return this.errorResponse(error, 'Failed to update the saved code investigation.');
    }
  }

  async codeGraphInvestigationDelete(event: any) {
    try {
      const workspace = await this.resolveCodeGraphWorkspace(event);
      const deleted = await codeGraphInvestigationRepository.delete(workspace.id, event.params.investigationId);
      return deleted ? this.json({ data: { deleted: true } }) : this.json({ error: 'Saved investigation not found.' }, 404);
    } catch (error) {
      return this.errorResponse(error, 'Failed to delete the saved code investigation.');
    }
  }

  async memoryList(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await workspaceMemoryService.list(workspace.id, {
        query: event.url.searchParams.get('q') ?? '',
        includeHistory: event.url.searchParams.get('history') === '1',
      }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao consultar a memoria do workspace.', 401);
    }
  }

  async memoryCreate(event: any) {
    try {
      const input = saveWorkspaceMemorySchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await workspaceMemoryService.create(workspace.id, input) }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao salvar a memoria do workspace.');
    }
  }

  async memoryRevise(event: any) {
    try {
      const input = reviseWorkspaceMemorySchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await workspaceMemoryService.revise(workspace.id, event.params.memoryId, input) });
    } catch (error) {
      if (error instanceof WorkspaceMemoryConflictError) return this.json({ error: error.message, current: error.current }, 409);
      return this.errorResponse(error, 'Falha ao revisar a memoria do workspace.');
    }
  }

  async memoryArchive(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await workspaceMemoryService.archive(workspace.id, event.params.memoryId) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao arquivar a memoria do workspace.');
    }
  }

  async huddleList(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await huddleService.snapshot(workspace.id, event.url.searchParams.get('selected')) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao consultar huddles.', 401);
    }
  }

  async huddleContribute(event: any) {
    try {
      const input = contributeHuddleTurnSchema.extend({ from: z.string().uuid() }).parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await huddleService.contribute(workspace.id, event.params.huddleId, input.from, ContributeHuddleTurnDto.from(input)) }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao registrar fala no huddle.');
    }
  }

  async listNotes(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const agentNodeId = String(event.url.searchParams.get('agentNodeId') ?? '').trim();
      return this.json({ data: await bridgeService.listNotes(workspace.id, agentNodeId || null) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao listar notas.', 401);
    }
  }

  async listApiClients(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const agentNodeId = String(event.url.searchParams.get('agentNodeId') ?? '').trim();
      return this.json({ data: await apiClientService.list(workspace.id, agentNodeId || null) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao listar clientes de API.', 401);
    }
  }

  async listImageWorkflows(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const { includeHistory } = imageWorkflowReadQuerySchema.parse(Object.fromEntries(event.url.searchParams));
      return this.json({ data: await imageWorkflowService.list(workspace.id, includeHistory) });
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to list image workflows.', 401);
    }
  }

  async createImageWorkflow(event: any) {
    try {
      const input = await CreateImageWorkflowRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const authenticated = this.terminalAgent(event, workspace.id);
      const actor = await this.resolveImageWorkflowActor(workspace.id, authenticated ?? input.from);
      return this.json({ data: await new CreateImageWorkflowAction().execute(new CreateImageWorkflowDto(workspace.id, { ...input, from: actor }, actor, authenticated)) }, 201);
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to create image workflow.');
    }
  }

  /** A checklist on the Canvas, by node id or exact title. */
  async checklistRead(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await planNodeService.checklist(workspace.id, String(event.params.nodeId)) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao ler o checklist.');
    }
  }

  /** The workspace's Adventure as the calling agent sees it (`?from=` marks its own hero). */
  async adventureRead(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      // Reading changes nothing: the live terminal marks its own hero, else the declared agent does.
      const authenticated = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      const from = event.url.searchParams.get('from');
      const caller = authenticated ?? (from ? (await bridgeService.callerAgent(workspace.id, from)).nodeId : null);
      return this.json({ data: await adventureService.agentView(workspace.id, caller) });
    } catch (error) {
      return this.errorResponse(error, 'Could not read the Adventure.');
    }
  }

  /** A camp action by an agent: its own hero, or the whole guild for the leader. */
  async adventureAct(event: any) {
    try {
      const input = bridgeAdventureActionSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      // Who acts is the live terminal the call comes from, never just the name it declares.
      const authenticated = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      if (!authenticated) return this.json({ error: 'Adventure actions require the active terminal identity.', code: 'agent-identity' }, 403);
      const caller = await bridgeService.callerAgent(workspace.id, authenticated);
      if (input.from !== caller.nodeId && (await bridgeService.callerAgent(workspace.id, input.from)).nodeId !== caller.nodeId) {
        return this.json({ error: 'The declared agent is not the terminal making the call.', code: 'agent-identity' }, 403);
      }
      return this.json({ data: await adventureService.actAs(workspace.id, { nodeId: caller.nodeId, leader: caller.maestro }, input.action) });
    } catch (error) {
      if (error instanceof AdventureError) return this.json({ error: error.code, code: error.code }, error.code === 'workspace' ? 404 : 403);
      return this.errorResponse(error, 'Could not complete the Adventure action.');
    }
  }

  /** Adds, checks, edits or removes checklist items on the latest content. */
  async checklistUpdate(event: any) {
    try {
      const input = bridgeChecklistOperationsSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({ data: await planNodeService.applyChecklist(workspace.id, String(event.params.nodeId), input.operations) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao alterar o checklist.');
    }
  }

  /** A calendar on the Canvas, by node id or exact title, its events by date. */
  async calendarRead(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await planNodeService.calendar(workspace.id, String(event.params.nodeId)) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao ler o calendário.');
    }
  }

  /** Adds, edits or removes calendar events on the latest content. */
  async calendarUpdate(event: any) {
    try {
      const input = bridgeCalendarOperationsSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({ data: await planNodeService.applyCalendar(workspace.id, String(event.params.nodeId), input.operations) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao alterar o calendário.');
    }
  }

  async readImageWorkflow(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const { includeHistory } = imageWorkflowReadQuerySchema.parse(Object.fromEntries(event.url.searchParams));
      return this.json({ data: await imageWorkflowService.read(workspace.id, event.params.nodeId, includeHistory) });
    } catch (error) {
      return this.imageWorkflowError(error, 'Image workflow not found.', 404);
    }
  }

  async runImageWorkflow(event: any) {
    try {
      const input = await BridgeRunImageWorkflowRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = input.from
        ? (await bridgeService.listAgents(workspace.id)).find((agent) => (
            agent.nodeId === input.from || agent.title.toLowerCase() === input.from?.toLowerCase()
          ))?.nodeId ?? null
        : null;
      const result = await new RunSavedImageWorkflowAction().execute(
        workspace.id,
        event.params.nodeId,
        input,
        actor,
      );
      return this.json({ data: result }, 201);
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to run image workflow.');
    }
  }

  async updateImageWorkflow(event: any) {
    try {
      const input = await UpdateImageWorkflowRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveImageWorkflowActor(workspace.id, input.from);
      return this.json({ data: await new UpdateImageWorkflowAction().execute(new UpdateImageWorkflowDto(workspace.id, event.params.nodeId, input, actor)) });
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to update image workflow.');
    }
  }

  async connectImageWorkflowNode(event: any) {
    try {
      const input = await ConnectImageWorkflowNodeRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveImageWorkflowActor(workspace.id, input.from);
      return this.json({ data: await new ConnectImageWorkflowNodeAction().execute(new ConnectImageWorkflowNodeDto(workspace.id, event.params.nodeId, input, actor)) }, 201);
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to connect image workflow node.');
    }
  }

  async disconnectImageWorkflowNode(event: any) {
    try {
      const input = await ConnectImageWorkflowNodeRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveImageWorkflowActor(workspace.id, input.from);
      return this.json({ data: await new DisconnectImageWorkflowNodeAction().execute(new ConnectImageWorkflowNodeDto(workspace.id, event.params.nodeId, input, actor)) });
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to disconnect image workflow node.');
    }
  }

  async addImageWorkflowReference(event: any) {
    try {
      const input = await AddImageWorkflowReferenceRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveImageWorkflowActor(workspace.id, input.from);
      return this.json({ data: await new AddImageWorkflowReferenceAction().execute(new AddImageWorkflowReferenceDto(workspace.id, event.params.nodeId, input, actor)) }, 201);
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to add image workflow reference.');
    }
  }

  async deleteImageWorkflow(event: any) {
    try {
      const input = await ImageWorkflowActorRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveImageWorkflowActor(workspace.id, input.from);
      return this.json({ data: await imageWorkflowService.remove(workspace.id, event.params.nodeId, actor) });
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to delete image workflow.');
    }
  }

  async completeImageWorkflow(event: any) {
    try {
      const input = await CompleteImageWorkflowRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = (await bridgeService.listAgents(workspace.id)).find((agent) => agent.nodeId === input.from)?.nodeId;
      if (!actor) throw new ImageWorkflowError('image_workflow_executor_unauthorized', 403);
      return this.json({ data: await new CompleteImageWorkflowAction().execute(
        CompleteImageWorkflowDto.from(workspace.id, event.params.nodeId, input, actor),
      ) });
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to complete image workflow.');
    }
  }

  async validateImageWorkflowOutput(event: any) {
    try {
      const input = await ValidateImageWorkflowOutputRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = (await bridgeService.listAgents(workspace.id)).find((agent) => agent.nodeId === input.from)?.nodeId;
      if (!actor) throw new ImageWorkflowError('image_workflow_executor_unauthorized', 403);
      return this.json({ data: await new ValidateImageWorkflowOutputAction().execute(
        ValidateImageWorkflowOutputDto.from(workspace.id, event.params.nodeId, input, actor),
      ) });
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to validate image workflow output.');
    }
  }

  async failImageWorkflow(event: any) {
    try {
      const input = await FailImageWorkflowRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = (await bridgeService.listAgents(workspace.id)).find((agent) => agent.nodeId === input.from)?.nodeId;
      if (!actor) throw new ImageWorkflowError('image_workflow_executor_unauthorized', 403);
      return this.json({ data: await new FailImageWorkflowAction().execute(
        FailImageWorkflowDto.from(workspace.id, event.params.nodeId, input, actor),
      ) });
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to report image workflow failure.');
    }
  }

  async cancelImageWorkflow(event: any) {
    try {
      const input = await ImageWorkflowActorRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveImageWorkflowActor(workspace.id, input.from);
      return this.json({ data: await imageWorkflowService.cancel(workspace.id, event.params.nodeId, actor) });
    } catch (error) {
      return this.imageWorkflowError(error, 'Failed to cancel image workflow.');
    }
  }

  async executeApiClientRequest(event: any) {
    try {
      const input = await ExecuteSavedApiClientRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await new ExecuteSavedApiClientRequestAction().execute({
        workspaceId: workspace.id,
        nodeId: event.params.nodeId,
        dto: ExecuteSavedApiClientRequestDto.from(input),
      }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao executar request salvo.');
    }
  }

  async createApiClient(event: any) {
    try {
      const input = await CreateAgentApiClientRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const data = await apiClientService.createForAgent(workspace.id, CreateAgentApiClientDto.from(input));
      bridgeService.notifyWorkspaceChanged(workspace.id);
      return this.json({ data }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao criar cliente de API.');
    }
  }

  async importApiClient(event: any) {
    try {
      const input = await ImportAgentApiClientRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const data = await apiClientService.importForAgent(workspace.id, ImportAgentApiClientDto.from(input));
      bridgeService.notifyWorkspaceChanged(workspace.id);
      return this.json({ data }, input.nodeId ? 200 : 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao importar cliente de API.');
    }
  }

  async readApiClient(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const from = String(event.url.searchParams.get('agentNodeId') ?? '').trim();
      if (!from) throw new Error('agentNodeId is required.');
      return this.json({ data: await apiClientService.readForAgent(workspace.id, event.params.nodeId, from) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao ler cliente de API.', 401);
    }
  }

  async replaceApiClient(event: any) {
    try {
      const input = await ReplaceAgentApiClientRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const data = await apiClientService.replaceForAgent(workspace.id, event.params.nodeId, ReplaceAgentApiClientDto.from(input));
      const repository = data.repository;
      const repositorySync = input.syncToSource && repository.linked && ['bruno', 'postman', 'openCollection'].includes(String(repository.kind))
        ? await apiClientSyncService.executeForAgent(workspace.id, event.params.nodeId, SyncAgentApiClientDto.from({ action: 'push', from: input.from }))
        : null;
      bridgeService.notifyWorkspaceChanged(workspace.id);
      const conflict = repositorySync && 'status' in repositorySync && repositorySync.status === 'conflict';
      const refreshed = conflict || !repositorySync
        ? data
        : await apiClientService.readForAgent(workspace.id, event.params.nodeId, input.from);
      return this.json({
        ...(conflict ? { error: 'The repository collection changed externally. Review sync status and choose pull or push explicitly.' } : {}),
        data: { ...refreshed, repositorySync },
      }, conflict ? 409 : 200);
    } catch (error) {
      if (error instanceof ApiClientFingerprintConflictError) {
        return this.json({ error: error.message, currentFingerprint: error.currentFingerprint }, 409);
      }
      return this.errorResponse(error, 'Falha ao atualizar cliente de API.');
    }
  }

  async syncApiClient(event: any) {
    try {
      const input = await SyncAgentApiClientRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const data = await apiClientSyncService.executeForAgent(workspace.id, event.params.nodeId, SyncAgentApiClientDto.from(input));
      const conflict = 'status' in data && data.status === 'conflict';
      if (input.action !== 'status' && !conflict) bridgeService.notifyWorkspaceChanged(workspace.id);
      return this.json({ data });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao sincronizar cliente de API.');
    }
  }

  async exportApiClient(event: any) {
    try {
      const input = await ExportAgentApiClientRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await apiClientService.exportForAgent(workspace.id, event.params.nodeId, ExportAgentApiClientDto.from(input)) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao exportar cliente de API.');
    }
  }

  async executeApiClientRunner(event: any) {
    try {
      const input = await ExecuteAgentApiClientRunnerRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await apiClientService.executeRunnerForAgent(
        workspace.id,
        event.params.nodeId,
        event.params.runnerId,
        ExecuteAgentApiClientRunnerDto.from(input),
      ) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao executar runner do cliente de API.');
    }
  }

  async deviceList(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await deviceService.snapshot(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao listar dispositivos.', 401);
    }
  }

  async deviceCommand(event: any) {
    try {
      const input = await DeviceCommandRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await new ExecuteDeviceCommandAction().execute({
        workspaceId: workspace.id,
        dto: ExecuteDeviceCommandDto.from(input),
      }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao controlar dispositivo.');
    }
  }

  async computerList(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const authenticatedActor = ptySessionManager.resolveBridgeAgent(
        workspace.id,
        String(event.request.headers.get('x-orkestrai-agent-token') ?? ''),
      );
      if (!authenticatedActor) throw new Error('Computer inspection requires an active Orkestrai terminal identity.');
      const [computer, secretRefs] = await Promise.all([computerService.snapshotForAgent(workspace.id), secretRefService.list(workspace.id)]);
      return this.json({ data: {
        ...computer,
        replyGrants: (await autonomyPolicyService.get(workspace.id)).policy.computerReplyGrants.filter(g => g.agentId === authenticatedActor),
        observation: computerObservationService.status(workspace.id),
        secretRefs: secretRefs.filter((secret) => secret.bindings.integrations.includes('computer') && secret.bindings.operations.includes('computer.type_secret')).map((secret) => ({
          ref: secret.ref,
          name: secret.name,
          purpose: secret.purpose,
          operations: secret.bindings.operations,
          destinations: secret.bindings.destinations,
        })),
      } });
    } catch (error) {
      return this.errorResponse(error, 'Failed to inspect desktop control.', 401);
    }
  }

  async automationCommand(event: any) {
    try {
      const dto = await BridgeAutomationCommandRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveAgentActor(workspace.id, dto.request.from);
      const assertRelevant = async () => {
        if (ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? '')) !== actor) throw new Error('Automation authoring requires the active terminal identity.');
      };
      await assertRelevant();
      return this.json({ data: await new ExecuteBridgeAutomationAction().execute(workspace.id, actor, dto, assertRelevant) });
    } catch (error) { return this.errorResponse(error, 'Failed to manage agent automation.'); }
  }

  async computerCommand(event: any) {
    try {
      const request = bridgeComputerCommandSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.resolveAgentActor(workspace.id, request.from);
      const authenticatedActor = ptySessionManager.resolveBridgeAgent(
        workspace.id,
        String(event.request.headers.get('x-orkestrai-agent-token') ?? ''),
      );
      if (!authenticatedActor || authenticatedActor !== actor) {
        throw new Error('Computer actions require the active terminal identity of the assigned agent.');
      }
      const task = (await taskBoardService.list(workspace.id)).find((candidate) => candidate.id === request.taskId);
      if (!task || task.assigneeNodeId !== actor || task.status === 'done') {
        throw new Error('Computer actions require an active task assigned to this agent.');
      }
      const result = await computerService.execute(workspace.id, request.input, {
        actorType: 'agent', actorId: actor, idempotencyKey: request.idempotencyKey, risk: request.risk,
        taskId: request.taskId,
        assertRelevant: async () => {
          const currentTask = (await taskBoardService.list(workspace.id)).find((candidate) => candidate.id === request.taskId);
          const currentWorkspace = await workspaceRepository.getWorkspace(workspace.id);
          if (!currentWorkspace || currentWorkspace.suspendedAt || !currentTask || currentTask.assigneeNodeId !== actor || currentTask.status === 'done') throw new Error('The workspace or assigned task is no longer active.');
          if (ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? '')) !== actor) throw new Error('The agent terminal is no longer authorized.');
        },
      });
      await controlCenterService.recordActivity({
        workspaceId: workspace.id,
        nodeId: actor,
        state: 'working',
        action: `computer:${request.input.command}`,
        taskId: request.taskId,
        metadata: { command: request.input.command, idempotencyKey: request.idempotencyKey, resultKind: result.kind },
        category: 'workflow',
        verb: 'controlled',
        objectType: 'computer',
        objectId: request.input.command,
        objectTitle: request.input.command,
        severity: 'info',
      });
      return this.json({ data: result });
    } catch (error) {
      return this.errorResponse(error, 'Failed to control the computer.');
    }
  }

  async listDesigns(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const designs = (await workspaceRepository.listNodes(workspace.id)).filter((node) => node.type === 'design');
      const data = await Promise.all(designs.map(async (node) => {
        const document = await designDocumentService.get(workspace.id, node.id);
        const payload = node.payload as Record<string, unknown>;
        const work = (payload.explorationWork ?? {}) as Record<string, unknown>;
        const review = (payload.visualReview ?? {}) as Record<string, unknown>;
        const lastProgressAt = typeof work.lastProgressAt === 'string' ? work.lastProgressAt : document.updatedAt;
        const stalled = isDesignExplorationStalled(work);
        const reviewStatus = review.status === 'approved' && review.revision === document.revision
          ? 'approved'
          : review.status === 'changes_requested' && review.revision === document.revision
            ? 'changes_requested'
            : document.revision > 0
              ? 'pending'
              : 'empty';
        return {
          nodeId: node.id,
          title: node.title || document.name,
          revision: document.revision,
          pages: document.pages.length,
          elements: document.elements.length,
          updatedAt: document.updatedAt,
          workflowKind: isDesignExplorationPayload(payload) ? 'design-exploration' : payload.workflowKind ?? null,
          direction: payload.direction ?? null,
          progress: stalled ? 'stalled' : work.phase ?? null,
          lastProgressAt,
          reviewStatus,
          reviewRevision: review.revision ?? null,
          reviewNote: review.note ?? '',
        };
      }));
      return this.json({ data });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao listar documentos de design.', 401);
    }
  }

  async readDesign(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await designDocumentService.get(workspace.id, event.params.nodeId) });
    } catch (error) {
      return this.errorResponse(error, 'Documento de design nao encontrado.', 404);
    }
  }

  async auditDesign(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const document = await designDocumentService.get(workspace.id, event.params.nodeId);
      return this.json({ data: auditDesignDocument(document) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao auditar documento de design.', 404);
    }
  }

  async applyDesignTemplate(event: any) {
    try {
      const input = z.object({
        templateId: z.enum(designTemplateIds as [typeof designTemplateIds[number], ...typeof designTemplateIds[number][]]),
        baseRevision: z.number().int().min(0),
        token: z.string().optional(),
        from: z.string().trim().max(120).optional(),
        taskId: z.string().uuid().nullable().optional(),
      }).parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const current = await designDocumentService.get(workspace.id, event.params.nodeId);
      if (current.revision !== input.baseRevision) throw new DesignRevisionConflictError(current);
      const document = await designDocumentService.apply(new ApplyDesignOperationsDto(
        workspace.id,
        event.params.nodeId,
        input.baseRevision,
        createDesignTemplate(input.templateId, current, uuidv7),
        { kind: 'agent', id: input.from ?? null, name: input.from ?? null, taskId: input.taskId ?? null },
        `Apply ${input.templateId} design template`,
        input.from ?? null,
      ));
      return this.json({ data: document });
    } catch (error) {
      if (error instanceof DesignRevisionConflictError) return this.json({ error: 'design_revision_conflict', data: error.current }, 409);
      return this.errorResponse(error, 'Falha ao aplicar template de design.');
    }
  }

  async applyDesign(event: any) {
    try {
      const input = bridgeDesignApplySchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const document = await designDocumentService.apply(new ApplyDesignOperationsDto(
        workspace.id,
        event.params.nodeId,
        input.baseRevision,
        input.operations,
        { kind: 'agent', id: input.from ?? null, name: input.from ?? null, taskId: input.taskId ?? null },
        input.summary,
        input.from ?? null,
      ));
      return this.json({ data: document });
    } catch (error) {
      if (error instanceof DesignRevisionConflictError) {
        return this.json({ error: 'design_revision_conflict', data: error.current }, 409);
      }
      if (error instanceof DesignLeaseConflictError) return this.json({ error: 'design_lease_conflict', data: error.lease }, 423);
      return this.errorResponse(error, 'Falha ao alterar documento de design.');
    }
  }

  async previewDesignCode(event: any) {
    try {
      const input = previewDesignDeliverySchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await designDeliveryService.preview(workspace.id, event.params.nodeId, input) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to preview generated design code.');
    }
  }

  async applyDesignCode(event: any) {
    try {
      const input = bridgeApplyDesignDeliverySchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const current = await designDocumentService.get(workspace.id, event.params.nodeId);
      if (current.revision !== input.baseRevision) throw new DesignRevisionConflictError(current);
      const applied = await designDeliveryService.apply(workspace.id, event.params.nodeId, input);
      const existing = current.codeArtifacts.find((artifact) => artifact.path === applied.artifact.path);
      const { id: _generatedId, ...artifactChanges } = applied.artifact;
      const operation = existing
        ? { kind: 'update-code-artifact' as const, artifactId: existing.id, changes: artifactChanges }
        : { kind: 'add-code-artifact' as const, artifact: applied.artifact };
      const document = await designDocumentService.apply(new ApplyDesignOperationsDto(
        workspace.id,
        event.params.nodeId,
        input.baseRevision,
        [operation],
        { kind: 'agent', id: input.from ?? null, name: input.from ?? null, taskId: input.taskId ?? null },
        input.summary ?? `Generate ${input.framework} code at ${applied.path}`,
        input.from ?? null,
      ));
      return this.json({ data: { ...applied, revision: document.revision } });
    } catch (error) {
      if (error instanceof DesignRevisionConflictError) return this.json({ error: 'design_revision_conflict', data: error.current }, 409);
      if (error instanceof DesignLeaseConflictError) return this.json({ error: 'design_lease_conflict', data: error.lease }, 423);
      return this.errorResponse(error, 'Failed to write generated design code.');
    }
  }

  async importDesignCode(event: any) {
    try {
      const input = bridgeImportDesignMarkupSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const imported = await designDeliveryService.import(workspace.id, event.params.nodeId, input);
      const document = await designDocumentService.apply(new ApplyDesignOperationsDto(
        workspace.id,
        event.params.nodeId,
        input.baseRevision,
        imported.operations,
        { kind: 'agent', id: input.from ?? null, name: input.from ?? null, taskId: input.taskId ?? null },
        input.summary ?? `Import ${input.format} as ${input.name}`,
        input.from ?? null,
      ));
      return this.json({ data: { ...imported, revision: document.revision } });
    } catch (error) {
      if (error instanceof DesignRevisionConflictError) return this.json({ error: 'design_revision_conflict', data: error.current }, 409);
      if (error instanceof DesignLeaseConflictError) return this.json({ error: 'design_lease_conflict', data: error.lease }, 423);
      return this.errorResponse(error, 'Failed to import code into the design.');
    }
  }

  async importFigmaSelection(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const contentLength = Number(event.request.headers.get('content-length') ?? 0);
      if (contentLength > 60 * 1024 * 1024) throw new Error('Figma plugin payload exceeds the 60 MB limit.');
      const input = bridgeFigmaSelectionSchema.parse(await event.request.json());
      return this.json({ data: await designFigmaService.importPluginSelection({
        workspaceId: workspace.id,
        nodeId: event.params.nodeId,
        ...input,
      }) });
    } catch (error) {
      if (error instanceof DesignRevisionConflictError) return this.json({ error: 'design_revision_conflict', data: error.current }, 409);
      return this.errorResponse(error, 'Failed to import the Figma plugin selection.');
    }
  }

  async inspectFigma(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const input = inspectDesignFigmaSchema.parse(await event.request.json());
      return this.json({ data: await designFigmaService.inspect(InspectDesignFigmaDto.from(workspace.id, event.params.nodeId, input)) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to inspect the Figma file.');
    }
  }

  async importFigma(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const input = importDesignFigmaSchema.parse(await event.request.json());
      return this.json({ data: await designFigmaService.import(ImportDesignFigmaDto.from(workspace.id, event.params.nodeId, input)) });
    } catch (error) {
      if (error instanceof DesignRevisionConflictError) return this.json({ error: 'design_revision_conflict', data: error.current }, 409);
      return this.errorResponse(error, 'Failed to import the Figma selection.');
    }
  }

  async previewFigmaSync(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const input = previewDesignFigmaSyncSchema.parse(await event.request.json());
      return this.json({ data: await designFigmaService.preview(PreviewDesignFigmaSyncDto.from(workspace.id, event.params.nodeId, input)) });
    } catch (error) {
      return this.errorResponse(error, 'Failed to preview Figma synchronization.');
    }
  }

  async applyFigmaSync(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const input = applyDesignFigmaSyncSchema.parse(await event.request.json());
      return this.json({ data: await designFigmaService.applySync(ApplyDesignFigmaSyncDto.from(workspace.id, event.params.nodeId, input)) });
    } catch (error) {
      if (error instanceof DesignRevisionConflictError) return this.json({ error: 'design_revision_conflict', data: error.current }, 409);
      return this.errorResponse(error, 'Failed to synchronize the Figma source.');
    }
  }

  async acknowledgeFigmaPush(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const input = acknowledgeDesignFigmaPushSchema.parse(await event.request.json());
      return this.json({ data: await designFigmaService.acknowledgePush(
        workspace.id,
        event.params.nodeId,
        input.linkId,
        input.baseRevision,
        input.nodeIds,
      ) });
    } catch (error) {
      if (error instanceof DesignRevisionConflictError) return this.json({ error: 'design_revision_conflict', data: error.current }, 409);
      return this.errorResponse(error, 'Failed to acknowledge Figma plugin updates.');
    }
  }

  async readFigmaAsset(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const asset = await designDocumentService.readAsset(workspace.id, event.params.nodeId, event.params.assetId);
      return new Response(Uint8Array.from(asset.bytes).buffer, {
        headers: {
          'Content-Type': asset.mimeType,
          'Content-Length': String(asset.bytes.byteLength),
          'Cache-Control': 'private, max-age=300',
          'Content-Disposition': `inline; filename="${asset.name.replace(/["\\]/g, '_')}"`,
        },
      });
    } catch (error) {
      return this.errorResponse(error, 'Design asset not found.', 404);
    }
  }

  async ask(event: any) {
    try {
      const input = await BridgeAskRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const authenticated = this.terminalAgent(event, workspace.id);
      if (input.sourceMessageId && !authenticated) throw new Error('BOT_AGENT_IDENTITY_REQUIRED');
      const result = input.raw
        ? await bridgeService.askRaw(workspace.id, { to: input.to, message: input.message, from: input.from })
        : await bridgeService.ask(workspace.id, {
            to: input.to,
            message: input.message,
            from: authenticated ?? input.from,
            taskId: input.taskId,
            sourceMessageId: input.sourceMessageId,
            verifiedActorNodeId: authenticated,
            timeoutMs: input.timeoutMs,
            external: input.external,
            signal: event.request.signal,
          });
      return this.json({ data: result });
    } catch (error) {
      if ((error as { code?: string }).code === 'PTY_INPUT_BUSY') return this.json({ error: (error as Error).message, code: 'PTY_INPUT_BUSY' }, 409);
      return this.errorResponse(error, 'Falha no ask.');
    }
  }

  async messageResult(event: any) {
    try {
      const input = await ReadBridgeMessageRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      return this.json({ data: await new ReadBridgeMessageAction().execute(new ReadBridgeMessageDTO(workspace.id, actor, input, event.request.signal)) });
    } catch (error) { return this.errorResponse(error, 'Message result unavailable.', 404); }
  }

  /** Explicit answer to a received message (orkestrai reply <messageId>). */
  async reply(event: any) {
    try {
      const input = await BridgeReplyRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      // A live terminal answers only as itself; `from` is the fallback for shells without a PTY token.
      const authenticated = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      const from = authenticated ?? input.from;
      return this.json({ data: await bridgeService.reply(workspace.id, { from, messageId: event.params.messageId, message: input.message }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao responder a mensagem.');
    }
  }

  /** Pending inbox items for the authenticated agent terminal; reading them marks them delivered. */
  async inbox(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      if (!actor) return this.json({ error: 'A caixa de entrada exige a identidade do terminal do agente.' }, 403);
      const query = bridgeInboxQuerySchema.parse({ limit: event.url.searchParams.get('limit') ?? undefined });
      return this.json({ data: await bridgeService.claimInbox(workspace.id, actor, query.limit) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao ler a caixa de entrada.');
    }
  }

  /** Machine-wide slot for a heavy command (orkestrai heavy -- <command>). */
  async heavyAcquire(event: any) {
    try {
      const input = bridgeHeavyAcquireSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const nodeId = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      return this.json({ data: await heavyRunService.acquire({ workspaceId: workspace.id, nodeId, label: input.label, taskId: input.taskId, ticket: input.ticket, waitMs: input.waitMs }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao reservar execução pesada.');
    }
  }

  async heavyHeartbeat(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const input = bridgeHeavyHeartbeatSchema.parse(await event.request.json().catch(() => ({})));
      const nodeId = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      return this.json({ data: await heavyRunService.renew(String(event.params.leaseId), { workspaceId: workspace.id, nodeId, label: input.label, taskId: input.taskId }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao renovar execução pesada.', 401);
    }
  }

  async heavyRelease(event: any) {
    try {
      await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const id = String(event.params.leaseId);
      const released = heavyRunService.release(id);
      if (!released) heavyRunService.leave(id);
      return this.json({ data: { released } });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao liberar execução pesada.', 401);
    }
  }

  async heavyStatus(event: any) {
    try {
      await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await heavyRunService.status() });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao consultar execuções pesadas.', 401);
    }
  }

  /** Message latency, inbox depth and throughput for the workspace (orkestrai stats). */
  async stats(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const hours = Number(event.url.searchParams.get('hours') ?? 24);
      return this.json({ data: await orchestrationStatsService.workspace(workspace.id, Number.isFinite(hours) ? hours : 24) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao calcular as métricas.', 401);
    }
  }

  async readNote(event: any) {
    try {
      const token = this.requireToken(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      return this.json({ data: await bridgeService.readNote(workspace.id, event.params.nodeId) });
    } catch (error) {
      return this.errorResponse(error, 'Nota nao encontrada.', 404);
    }
  }

  async writeNote(event: any) {
    try {
      const input = await BridgeNoteWriteRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({ data: await bridgeService.writeNote(workspace.id, event.params.nodeId, input.content) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao escrever nota.');
    }
  }

  async createNote(event: any) {
    try {
      const input = bridgeNoteCreateSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({ data: await bridgeService.createNote(workspace.id, input) }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao criar nota.');
    }
  }

  async editNote(event: any) {
    try {
      const input = await BridgeNoteEditRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({ data: await bridgeService.editNote(workspace.id, event.params.nodeId, input.old, input.new) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao editar nota.');
    }
  }

  async notify(event: any) {
    try {
      const input = await BridgeNotifyRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({ data: await bridgeService.notify(workspace, input) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao notificar.');
    }
  }

  /** The agent whose live terminal makes this call (ORKESTRAI_AGENT_TOKEN), or null without one. */
  private terminalAgent(event: any, workspaceId: string): string | null {
    return ptySessionManager.resolveBridgeAgent(workspaceId, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
  }

  /** An agent posts to the team channel or to its conversation with the owner. */
  async channelPost(event: any) {
    try {
      const input = await BridgeChannelPostRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      // A live terminal posts only as itself; `from` is the fallback for shells without a PTY token.
      const from = this.terminalAgent(event, workspace.id) ?? input.from;
      return this.json({ data: await bridgeService.postToChannel(workspace.id, { ...input, from }) }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao postar na conversa.');
    }
  }

  /** An agent asks the owner; the answer arrives later in the agent's inbox. */
  async askOwner(event: any) {
    try {
      const input = await BridgeAskOwnerRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const from = this.terminalAgent(event, workspace.id) ?? input.from;
      return this.json({ data: await bridgeService.askOwner(workspace, { ...input, from }) }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao perguntar ao dono.');
    }
  }

  async closeQuestion(event: any) {
    try {
      const input = await BridgeCloseQuestionRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      // Answering for the owner is the leader's (or the asker's) power: it acts only as the
      // terminal that calls, never as the agent a shared workspace token names.
      const actor = this.terminalAgent(event, workspace.id);
      if (!actor) return this.json({ error: 'Fechar uma pergunta exige a identidade do terminal do agente (ORKESTRAI_AGENT_TOKEN).' }, 403);
      return this.json({ data: await bridgeService.closeOwnerQuestion(workspace, { ...input, from: actor }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao fechar a pergunta.');
    }
  }

  async escalateQuestion(event: any) {
    try {
      const input = await BridgeEscalateQuestionRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const actor = this.terminalAgent(event, workspace.id);
      if (!actor) return this.json({ error: 'Levar uma pergunta ao dono exige a identidade do terminal do líder (ORKESTRAI_AGENT_TOKEN).' }, 403);
      return this.json({ data: await bridgeService.escalateOwnerQuestion(workspace, { ...input, from: actor }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao levar a pergunta ao dono.');
    }
  }

  async activity(event: any) {
    try {
      const input = await BridgeActivityRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({ data: await bridgeService.reportActivity(workspace.id, input) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao atualizar o estado do agente.');
    }
  }

  async switchAgentProfile(event: any) {
    try {
      const input = await SwitchAgentProfileRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const actor = await this.resolveAgentActor(workspace.id, input.from);
      const authenticated = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      if (!authenticated || authenticated !== actor) return this.json({ error: 'Account changes require the active agent terminal identity.' }, 403);
      const target = input.agent ? await this.resolveAgentActor(workspace.id, input.agent) : actor;
      const origin = await workspaceRepository.getNode(actor);
      const coordinator = origin?.payload as { maestro?: boolean; personalBot?: boolean } | undefined;
      if (target !== actor && !(coordinator?.maestro || coordinator?.personalBot)) return this.json({ error: 'A specialist can change only its own account.' }, 403);
      const task = (await taskBoardService.list(workspace.id)).find(item => item.id === input.taskId);
      if (!task || task.assigneeNodeId !== actor || ['todo', 'done'].includes(task.status)) return this.json({ error: 'Account changes require an active assigned task.' }, 403);
      if (!(await autonomyPolicyService.runWindow(workspace.id, 'agent_profile_change')).allowed) return this.json({ error: 'Workspace execution is paused.' }, 403);
      const node = await workspaceRepository.getNode(target);
      const payload = node?.payload as { provider?: string; agentSessionId?: string } | undefined;
      if (!payload?.provider) throw new Error('The target has no provider.');
      const profile = input.profile ? await providerProfileService.resolveByIdOrName(payload.provider, input.profile) : null;
      if (input.profile && !profile) throw new Error('Profile not found for this provider.');
      const changed = await workspaceService.changeTerminalProvider(ChangeTerminalProviderDto.from(workspace.id, target, { provider: payload.provider, profileId: profile?.id ?? null }));
      return this.json({ data: { nodeId: target, provider: payload.provider, profileId: profile?.id ?? null,
        conversationPreserved: Boolean(payload.agentSessionId && (changed?.payload as { agentSessionId?: string } | undefined)?.agentSessionId === payload.agentSessionId) } });
    } catch (error) { return this.errorResponse(error, 'Account change failed.'); }
  }

  async recruit(event: any) {
    try {
      const input = await BridgeRecruitRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const result = await bridgeService.recruit(workspace.id, {
        from: this.terminalAgent(event, workspace.id) ?? input.from,
        verifiedActorNodeId: this.terminalAgent(event, workspace.id),
        title: input.title,
        provider: input.provider,
        profile: input.profile,
        defaultProfile: input.defaultProfile,
        model: input.model,
        effort: input.effort,
        role: input.role,
        x: input.x,
        y: input.y,
        replace: input.replace,
        floorId: input.floorId,
      });
      return this.json({ data: result }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao recrutar agente.');
    }
  }

  async dismiss(event: any) {
    try {
      const input = await BridgeDismissRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const actor = this.terminalAgent(event, workspace.id);
      return this.json({ data: await bridgeService.dismiss(workspace.id, { from: actor ?? input.from, verifiedActorNodeId: actor, target: input.target }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao dispensar agente.');
    }
  }

  async connect(event: any) {
    try {
      const input = await BridgeConnectRequest.validate(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const actor = this.terminalAgent(event, workspace.id);
      return this.json({ data: await bridgeService.connectNodes(workspace.id, { from: actor ?? input.from, verifiedActorNodeId: actor, source: input.source, to: input.to }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao conectar nos.');
    }
  }

  async reassign(event: any) {
    try {
      const input = bridgeReassignSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({
        data: await bridgeService.reassignRole(workspace.id, {
          from: this.terminalAgent(event, workspace.id) ?? input.from,
          verifiedActorNodeId: this.terminalAgent(event, workspace.id),
          target: input.target,
          role: input.role,
          prompt: input.prompt,
        }),
      });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao reatribuir papel.');
    }
  }

  async roleShow(event: any) {
    try {
      const token = this.requireToken(event);
      const name = event.url.searchParams.get('name');
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      if (name) {
        const role = await roleService.get(workspace.id, name);
        if (!role) throw new Error(`Responsabilidade "${name}" nao encontrada.`);
        return this.json({ data: role });
      }
      return this.json({ data: await roleService.list(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao ler responsabilidade.', 404);
    }
  }

  async roleWrite(event: any) {
    try {
      const input = bridgeRoleWriteSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({ data: await roleService.save(workspace.id, input) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao escrever responsabilidade.');
    }
  }

  async roleEdit(event: any) {
    try {
      const input = bridgeRoleEditSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      return this.json({ data: await roleService.edit(workspace.id, input.name, input.old, input.new) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao editar responsabilidade.');
    }
  }

  async portal(event: any) {
    try {
      const input = managedPortalCommandSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const portal = await bridgeService.resolvePortal(workspace.id, input.nodeId);
      const actor = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      if (!actor) throw new Error('Portal control requires an authenticated active agent terminal.');
      if (input.taskId) {
        const task = (await taskBoardService.list(workspace.id)).find((task) => task.id === input.taskId);
        if (!task || task.assigneeNodeId !== actor || task.status === 'done') throw new Error('The supplied Portal task must be active and assigned to this agent.');
      }
      const result = await managedPortalService.execute(workspace.id, { ...input, from: actor, nodeId: portal.id }, { actorType: 'agent', actorId: actor });
      if (input.action === 'screenshot' && result.ok) {
        // The agent gets a PNG it can open, not megabytes of base64 it cannot view,
        // by a path in its own runtime: WSL terminals read the Linux path.
        const file = await savePortalScreenshot(workspace.workingDir, portal.title ?? null, result.result);
        if (!file) throw new Error('Portal screenshot could not be saved.');
        const agent = await workspaceRepository.getNode(actor);
        const path = workspaceFileForTerminal(workspace, agent?.payload as TerminalNodePayload | undefined, file.relativePath);
        return this.json({ data: { ...result, result: { ...file, path } } });
      }
      return this.json({ data: result }, result.ok ? 200 : 400);
    } catch (error) {
      return this.errorResponse(error, 'Falha na automacao do portal.');
    }
  }

  /** Cria um portal no canvas (o portal em si so abre URL depois, via `portal`). */
  async portalCreate(event: any) {
    try {
      const input = z
        .object({
          token: z.string().trim().min(1).nullish(),
          from: z.string().trim().min(1, 'Informe o agente maestro (from).'),
          url: z.string().trim().min(1, 'Informe a URL do portal.'),
          title: z.string().trim().nullish(),
          connect: z.string().trim().nullish(),
          forceNew: z.boolean().default(false),
        })
        .parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const result = await bridgeService.createPortal(workspace.id, {
        from: this.terminalAgent(event, workspace.id) ?? input.from,
        verifiedActorNodeId: this.terminalAgent(event, workspace.id),
        url: input.url,
        title: input.title,
        connect: input.connect,
        forceNew: input.forceNew,
      });
      return this.json({ data: result }, result.reused ? 200 : 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao criar portal.');
    }
  }

  /** Token da ponte de um workspace (para a UI exibir/copiar). */
  async workspaceToken(event: any) {
    try {
      const token = await bridgeService.getOrCreateToken(event.params.id, event.url.origin);
      return this.json({ data: { token } });
    } catch (error) {
      return this.errorResponse(error, 'Workspace nao encontrado.', 404);
    }
  }

  // -- Quadro de tarefas (kanban) via bridge ----------------------------------

  private async assigneeNodeId(workspaceId: string, assignee?: string | null): Promise<string | null> {
    if (!assignee) return null;
    const agents = await bridgeService.listAgents(workspaceId);
    const normalized = assignee.trim().toLowerCase();
    const agent =
      agents.find((item) => item.nodeId === assignee) ??
      agents.find((item) => item.title.toLowerCase() === normalized) ??
      agents.find((item) => item.title.toLowerCase().includes(normalized));
    if (!agent) throw new Error(`Agente "${assignee}" nao encontrado para atribuir a tarefa.`);
    return agent.nodeId;
  }

  /**
   * Nota por id ou titulo (espelha assigneeNodeId): undefined = nao mexe,
   * null/'' = desvincula, string = vincula (id, titulo exato ou parcial).
   */
  private async noteNodeId(workspaceId: string, note?: string | null): Promise<string | null | undefined> {
    if (note === undefined) return undefined;
    if (note === null || note.trim() === '') return null;
    const nodes = await workspaceRepository.listNodes(workspaceId, undefined, true);
    const notes = nodes.filter((node) => node.type === 'note');
    const normalized = note.trim().toLowerCase();
    const found =
      notes.find((node) => node.id === note) ??
      notes.find((node) => (node.title ?? '').toLowerCase() === normalized) ??
      notes.find((node) => (node.title ?? '').toLowerCase().includes(normalized));
    if (!found) throw new Error(`Nota "${note}" nao encontrada para vincular a tarefa.`);
    return found.id;
  }

  async taskList(event: any) {
    try {
      const token = this.requireToken(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      const input = bridgeTaskQuerySchema.parse(Object.fromEntries(event.url.searchParams));
      const assigneeNodeId = await this.assigneeNodeId(workspace.id, input.assignee);
      return this.json(await taskBoardService.agentPage(workspace.id, { ...input, assigneeNodeId: assigneeNodeId ?? undefined }));
    } catch (error) {
      return this.errorResponse(error, 'Falha ao listar tarefas.', 401);
    }
  }

  async taskRead(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await taskBoardService.read(workspace.id, event.params.taskId) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao consultar tarefa.');
    }
  }

  async taskColumns(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await boardColumnService.list(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao listar colunas.', 401);
    }
  }

  async workspaceGuide(event: any) {
    try {
      await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const topic = z.string().trim().min(1).max(120).optional().parse(event.url.searchParams.get('topic') ?? undefined);
      return this.json({ data: bridgeService.guide(topic) });
    } catch (error) { return this.errorResponse(error, 'Could not read workspace guide.'); }
  }

  async taskCreate(event: any) {
    try {
      const input = bridgeBoardTaskSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const assigneeNodeId = await this.assigneeNodeId(workspace.id, input.assignee);
      await bridgeService.assertTaskAssignment(workspace.id, assigneeNodeId, input.leaderWork);
      const caller = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      const task = await taskBoardService.create(workspace.id, {
        title: input.title,
        description: input.description ?? null,
        dependencies: input.dependencies,
        assigneeNodeId,
        // Self-authored work is already in progress in this terminal.
        dispatch: !caller || caller !== assigneeNodeId,
        noteId: (await this.noteNodeId(workspace.id, input.note)) ?? null,
        createdBy: input.from ?? 'agente',
        status: input.status,
      });
      // O quadro aparece no canvas junto com a primeira tarefa.
      await bridgeService.ensureTasksBoard(workspace.id).catch(() => {});
      return this.json({ data: task }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao criar tarefa.');
    }
  }

  async taskUpdate(event: any) {
    try {
      const input = bridgeBoardTaskUpdateSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const assigneeNodeId = input.assignee !== undefined ? await this.assigneeNodeId(workspace.id, input.assignee) : undefined;
      await bridgeService.assertTaskAssignment(workspace.id, assigneeNodeId, input.leaderWork);
      const task = await taskBoardService.update(workspace.id, event.params.taskId, {
        status: input.status,
        description: input.description,
        dependencies: input.dependencies,
        assigneeNodeId,
        noteId: await this.noteNodeId(workspace.id, input.note),
        notifyCompletion: true,
        completedBy: input.from,
      });
      return this.json({ data: task });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao atualizar tarefa.');
    }
  }

  /** Historico do quadro (concluidas + arquivadas) via bridge. */
  async taskHistory(event: any) {
    try {
      const token = this.requireToken(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      const input = bridgeTaskQuerySchema.parse(Object.fromEntries(event.url.searchParams));
      const assigneeNodeId = await this.assigneeNodeId(workspace.id, input.assignee);
      return this.json(await taskBoardService.agentPage(workspace.id, { ...input, assigneeNodeId: assigneeNodeId ?? undefined }, true));
    } catch (error) {
      return this.errorResponse(error, 'Falha ao consultar o historico.', 401);
    }
  }

  // -- FS via bridge (orkestrai fs) --------------------------------------------

  async attentionMarkAllRead(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      if (!actor) return this.json({ error: 'Reading attention items requires an authenticated workspace agent.' }, 403);
      const input = await MarkAttentionReadRequest.validate(event);
      if (input.workspaceId && input.workspaceId !== workspace.id) return this.json({ error: 'Attention workspace does not match the authenticated workspace.' }, 403);
      return this.json({ data: await markAttentionReadAction.execute(new MarkAttentionReadDto(workspace.id)) });
    } catch (error) {
      return this.errorResponse(error, 'Could not mark attention items as read.');
    }
  }

  async fsOpenFolder(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = ptySessionManager.resolveBridgeAgent(workspace.id, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
      if (!actor) return this.json({ error: 'Opening a folder requires an authenticated workspace agent.' }, 403);
      const input = await OpenWorkspaceFolderRequest.validate(event);
      return this.json({ data: await filesystemService.openFolder(OpenWorkspaceFolderDto.from(workspace.id, actor, input)) });
    } catch (error) {
      return this.errorResponse(error, 'Could not open the workspace folder.');
    }
  }

  async fsRead(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const path = String(event.url.searchParams.get('path') ?? '');
      if (!path) throw new Error('Informe ?path=');
      return this.json({ data: await filesystemService.read(workspace.id, path) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao ler arquivo.');
    }
  }

  async fsWrite(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const body = await event.request.json();
      return this.json({ data: await filesystemService.write(workspace.id, String(body.path ?? ''), String(body.content ?? '')) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao escrever arquivo.');
    }
  }

  async fsSearch(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const query = String(event.url.searchParams.get('q') ?? '');
      return this.json({ data: await filesystemService.search(workspace.id, query, { byContent: event.url.searchParams.get('content') === '1' }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha na busca.');
    }
  }

  /** Re-despacha a tarefa para o agente atribuido (orkestrai run <taskId>). */
  async taskDispatch(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await taskBoardService.redispatch(workspace.id, event.params.taskId) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao despachar tarefa.');
    }
  }

  /** TTS sob demanda (orkestrai say): fala no desktop via broadcast do canvas. */
  async say(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const body = await event.request.json();
      const text = String(body.text ?? '').trim().slice(0, 500);
      if (!text) throw new Error('Informe o texto.');
      const broadcast = (globalThis as { __orkestraiBroadcast?: (payload: Record<string, unknown>) => void }).__orkestraiBroadcast;
      broadcast?.({ type: 'say', workspaceId: workspace.id, text });
      return this.json({ data: { said: true } });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao falar.');
    }
  }

  /** Arquiva uma tarefa concluida via bridge. */
  async taskArchive(event: any) {
    try {
      const token = this.tokenFrom(event, null);
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      return this.json({ data: await taskBoardService.archive(workspace.id, event.params.taskId) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao arquivar tarefa.');
    }
  }

  /** Arquiva TODAS as concluidas via bridge (limpeza do quadro). */
  async taskArchiveDone(event: any) {
    try {
      const token = this.tokenFrom(event, null);
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      return this.json({ data: await taskBoardService.archiveDone(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao arquivar concluidas.');
    }
  }

  // -- Andares (worktrees) via bridge ------------------------------------------

  async floorAudit(event: any) {
    try {
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      return this.json({ data: await floorService.audit(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao auditar andares.');
    }
  }

  async floorCleanup(event: any) {
    try {
      const input = cleanupFloorsSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
      const actor = await this.requireFloorCleanupActor(event, workspace.id, input);
      if (input.entries.some((entry) => entry.archive)) {
        const node = await workspaceRepository.getNode(actor);
        if (!(node?.payload as { maestro?: boolean } | undefined)?.maestro) throw new Error('Só o líder arquiva andares com commits fora da main.');
      }
      const result = await floorService.cleanup(workspace.id, input.entries);
      await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: actor, taskId: input.taskId,
        state: 'working', action: 'floor:cleanup', category: 'git', verb: 'executed', objectType: 'repository',
        metadata: { removed: result.filter((item) => item.removed).length, preserved: result.filter((item) => !item.removed).length } });
      return this.json({ data: result });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao limpar andares.');
    }
  }

  private async requireFloorCleanupActor(event: any, workspaceId: string, input: { from: string; taskId: string }) {
    const actor = await this.resolveAgentActor(workspaceId, input.from);
    const authenticated = ptySessionManager.resolveBridgeAgent(workspaceId, String(event.request.headers.get('x-orkestrai-agent-token') ?? ''));
    if (!authenticated || authenticated !== actor) throw new Error('A limpeza exige a identidade do terminal ativo.');
    const task = (await taskBoardService.list(workspaceId)).find((item) => item.id === input.taskId);
    if (!task || task.assigneeNodeId !== actor || ['todo', 'done'].includes(task.status)) throw new Error('A limpeza exige uma tarefa ativa atribuida ao agente.');
    if (!(await autonomyPolicyService.runWindow(workspaceId, 'floor_cleanup')).allowed) throw new Error('A limpeza esta pausada pela politica do workspace.');
    return actor;
  }

  async floorList(event: any) {
    try {
      const token = this.requireToken(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      return this.json({ data: await floorService.list(workspace.id) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao listar andares.', 401);
    }
  }

  async floorCreate(event: any) {
    try {
      const input = bridgeFloorCreateSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      const floor = await floorService.create(workspace.id, {
        name: input.name,
        branch: input.branch ?? undefined,
        existingBranch: input.existingBranch,
        cloneLayout: input.cloneLayout,
      });
      return this.json({ data: floor }, 201);
    } catch (error) {
      return this.errorResponse(error, 'Falha ao criar andar.');
    }
  }

  async floorPreview(event: any) {
    try {
      const token = this.requireToken(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      await floorService.requireFloor(workspace.id, event.params.floorId);
      const target = event.url.searchParams.get('target') ?? undefined;
      return this.json({ data: await floorService.landingPreview(event.params.floorId, target) });
    } catch (error) {
      return this.errorResponse(error, 'Falha na previa de aterrissagem.');
    }
  }

  async floorLand(event: any) {
    try {
      const input = bridgeFloorLandSchema.parse(await event.request.json());
      const workspace = await bridgeService.resolveWorkspaceByToken(this.tokenFrom(event, input.token));
      await floorService.requireFloor(workspace.id, event.params.floorId);
      return this.json({ data: await floorService.land(event.params.floorId, input.targetBranch ?? undefined, { commitPending: input.commitPending, message: input.message ?? undefined }) });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao aterrissar andar.');
    }
  }

  async floorRemove(event: any) {
    try {
      const token = this.requireToken(event);
      const workspace = await bridgeService.resolveWorkspaceByToken(token);
      await floorService.requireFloor(workspace.id, event.params.floorId);
      const input = cleanupFloorsSchema.parse({ from: event.url.searchParams.get('from'), taskId: event.url.searchParams.get('taskId'),
        entries: [{ floorId: event.params.floorId, revision: event.url.searchParams.get('revision') }] });
      const actor = await this.requireFloorCleanupActor(event, workspace.id, input);
      const deleteBranch = event.url.searchParams.get('deleteBranch') === 'true';
      const result = await floorService.remove(event.params.floorId, deleteBranch, input.entries[0].revision);
      await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: actor, taskId: input.taskId,
        state: 'working', action: 'floor:remove', category: 'git', verb: 'executed', objectType: 'repository', metadata: { floorId: event.params.floorId } });
      return this.json({ data: result });
    } catch (error) {
      return this.errorResponse(error, 'Falha ao remover andar.');
    }
  }

  private requireToken(event: any): string {
    const header = event.request.headers.get('authorization');
    if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length).trim();
    const fromQuery = event.url.searchParams.get('token');
    if (fromQuery) return fromQuery;
    throw new Error('Informe o token da ponte (Bearer ou ?token=).');
  }

  /** Token do corpo (CLI legada) com fallback para o header Authorization. */
  private tokenFrom(event: any, bodyToken?: string | null): string {
    return bodyToken ?? this.requireToken(event);
  }

  private async resolveCodeGraphWorkspace(event: any, requireFresh = true) {
    const workspace = await bridgeService.resolveWorkspaceByToken(this.requireToken(event));
    if (workspace.codeIntelligenceMode !== 'assisted') {
      throw new CodeGraphAccessError(workspace.codeIntelligenceMode);
    }
    (event.locals ??= {}).codeGraphWorkspaceId = workspace.id;
    if (requireFresh) {
      const snapshot = await codeGraphIndexService.availableSnapshot(workspace.id);
      const refreshing = snapshot.projects.some(project => project.status === 'indexing');
      const outdated = snapshot.projects.some(project => project.status !== 'ready');
      const state = refreshing ? 'refreshing' as const : outdated ? 'outdated' as const : 'committed' as const;
      event.locals.codeGraphSnapshot = { state, revisionIds: snapshot.projects.flatMap(project => project.currentRevisionId ? [project.currentRevisionId] : []) };
      setCodeGraphQuerySnapshot(event.locals.codeGraphSnapshot);
      event.setHeaders?.({ 'x-orkestrai-code-graph-state': state });
    }
    return workspace;
  }

  private async resolveImageWorkflowActor(workspaceId: string, from: string): Promise<string> {
    const actor = (await bridgeService.listAgents(workspaceId)).find((agent) => (
      agent.nodeId === from || agent.title.toLowerCase() === from.toLowerCase()
    ));
    if (!actor) throw new ImageWorkflowError('image_workflow_executor_unauthorized', 403);
    return actor.nodeId;
  }

  private async resolveAgentActor(workspaceId: string, from: string): Promise<string> {
    const normalized = from.trim().toLowerCase();
    const actor = (await bridgeService.listAgents(workspaceId)).find((agent) => (
      agent.nodeId === from || agent.title.toLowerCase() === normalized
    ));
    if (!actor) throw new Error('Agent is not part of this workspace.');
    return actor.nodeId;
  }

  private errorResponse(error: unknown, fallback: string, status = 400) {
    if (error instanceof CodeGraphSemanticPreparingError || error instanceof CodeGraphPreparingError) return this.json({ error: error.message, code: error.code }, error.status);
    if (error instanceof AutonomyGatePendingError) return this.json({ error: `${error.message} Gate: ${error.gate.id}. Wait for the owner decision, inspect the current target, then retry with the same idempotency key.`, gateId: error.gate.id }, 409);
    const responseStatus = error instanceof CodeGraphAccessError ? error.status : status;
    return this.json({ error: error instanceof Error ? error.message : fallback }, responseStatus);
  }

  private imageWorkflowError(error: unknown, fallback: string, status = 400) {
    if (error instanceof ImageWorkflowError) return this.json({ error: error.code }, error.status);
    if (error instanceof z.ZodError) return this.json({ error: error.issues[0]?.message ?? 'image_workflow_validation_failed' }, 422);
    return this.json({ error: fallback }, status);
  }
}
