import { FormRequest } from '@beeblock/svelar/forms';
import { botKnowledgeUploadSchema } from '../../../contracts/schemas/bot-knowledge.schema.js';

export class BotKnowledgeUploadRequest extends FormRequest {
  rules() { return botKnowledgeUploadSchema; }
  authorize() { return true; }
  passedValidation(data: unknown) { return botKnowledgeUploadSchema.parse(data); }
}
