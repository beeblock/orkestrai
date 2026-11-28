import { Controller, type RequestEvent } from '@beeblock/svelar/routing';
import { botKnowledgeService } from '../../../application/services/BotKnowledgeService.js';
import { BotKnowledgeUploadDto } from '../../../application/dto/BotKnowledgeUploadDto.js';
import { BotKnowledgeUploadRequest } from '../requests/BotKnowledgeUploadRequest.js';

const KNOWN = /^(?:BOT_KNOWLEDGE_[A-Z_]+|PERSONAL_BOT_NOT_FOUND|WORKSPACE_NOT_FOUND|WORKSPACE_SUSPENDED)$/;

export class BotKnowledgeController extends Controller {
  async upload(event: RequestEvent) {
    try {
      const input = await BotKnowledgeUploadRequest.validate({ ...event, params: {} });
      const dto = await BotKnowledgeUploadDto.from(event.params.id, input);
      return this.json({ data: await botKnowledgeService.upload(dto) }, 201);
    } catch (error) { return this.failure(error); }
  }

  private failure(error: unknown) {
    // Validation messages are our own codes; filesystem errors never reach the browser.
    const errors = (error as { errors?: Record<string, string[]> })?.errors;
    const validation = errors ? Object.values(errors).flat().find(message => KNOWN.test(message)) ?? 'BOT_KNOWLEDGE_INVALID' : null;
    const message = validation ?? (error instanceof Error && KNOWN.test(error.message) ? error.message : 'BOT_KNOWLEDGE_FAILED');
    const status = message.endsWith('NOT_FOUND') ? 404 : message === 'BOT_KNOWLEDGE_DUPLICATE' ? 409 : message === 'BOT_KNOWLEDGE_FILE_SIZE' ? 413 : 422;
    return this.json({ error: message }, status);
  }
}
