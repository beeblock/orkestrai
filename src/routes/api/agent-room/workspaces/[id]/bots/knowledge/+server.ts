import { BotKnowledgeController } from '$lib/modules/agent-room/interface/http/controllers/BotKnowledgeController.js';
const controller = new BotKnowledgeController();
export const POST = controller.handle('upload');
