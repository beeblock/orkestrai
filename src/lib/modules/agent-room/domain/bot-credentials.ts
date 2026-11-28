/**
 * Credential-shaped text that must never reach a public bot reply, its public
 * policy copy or its knowledge base excerpts. The pattern is non-global, so
 * `test` has no lastIndex state shared between callers.
 */
export const botCredentialPattern = /-----BEGIN (?:[A-Z ]*PRIVATE KEY)-----|\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{20,})\b|\bBearer\s+[A-Za-z0-9._~+\/-]{20,}|\b(?:password|passwd|senha|contrase[ñn]a|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret)\s*[:=]\s*["']?[^\s"']{6,}/i;

export function containsBotCredential(text: string): boolean {
  return botCredentialPattern.test(text);
}
