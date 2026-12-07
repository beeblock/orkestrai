/**
 * Bounds for "ask a colleague": a customer-facing bot may put one factual question
 * to another bot of the same workspace. The colleague answers in a fresh, separate
 * model call with only its own public role, reference data, knowledge base and web
 * search setting; it cannot consult anyone else, start workflows or run actions.
 */
export const BOT_COLLEAGUES = Object.freeze({
  maxColleagues: 8,
  maxConsultsPerTurn: 3,
  maxQuestionCharacters: 800,
  maxAnswerCharacters: 2_000,
  maxConsultSearches: 4,
  consultTimeoutMs: 90_000,
  /** Whole public turn budget for a bot that may consult colleagues (180 s otherwise). */
  turnBudgetMs: 300_000,
});

/** What the test chat shows about one consultation; the owner sees it, the customer never does. */
export type BotColleagueConsultRecord = {
  nodeId: string;
  title: string;
  question: string;
  answer: string | null;
  failed: boolean;
};
