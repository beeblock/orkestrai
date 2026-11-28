import type { BotKnowledgeUploadInput } from '../../contracts/schemas/bot-knowledge.schema.js';

/** One validated multipart upload, read into memory only after its size was bounded. */
export class BotKnowledgeUploadDto {
  private constructor(readonly workspaceId: string, readonly nodeId: string, readonly name: string, readonly bytes: Uint8Array) {}
  static async from(workspaceId: string, input: BotKnowledgeUploadInput): Promise<BotKnowledgeUploadDto> {
    return new BotKnowledgeUploadDto(workspaceId, input.nodeId, input.file.name, new Uint8Array(await input.file.arrayBuffer()));
  }
}
