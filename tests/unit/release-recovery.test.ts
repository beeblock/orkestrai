import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { recoveryRunId, validateRecoveryEvidence } from '../../scripts/release-recovery.mjs';

const now = Date.parse('2026-11-30T16:00:00Z');
const sha = 'a'.repeat(40);
function fixture() {
  const nativeJob = { id: 9, name: 'Verify packaged voice on Apple Silicon', status: 'completed', conclusion: 'cancelled', runner_id: 0, runner_name: '', steps: [] as unknown[] };
  const names = ['Validate release tag', 'Build macOS (x64)', 'Build macOS (arm64)', 'Build Windows (x64)', 'Build Linux (x64)'];
  return {
    tag: 'v0.57.0', sourceSha: sha, packageVersion: '0.57.0', release: null as { draft: boolean } | null,
    run: { id: 100, repository: { full_name: 'beeblock/orkestrai' }, head_repository: { full_name: 'beeblock/orkestrai' }, path: '.github/workflows/release.yml', event: 'push', head_branch: 'v0.57.0', head_sha: sha, status: 'completed', conclusion: 'failure', created_at: '2026-11-30T14:00:00Z' },
    jobs: [...names.map((name, index) => ({ id: index + 1, name, status: 'completed', conclusion: 'success' })), nativeJob], nativeJob,
    annotations: [{ message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }],
    ciRuns: [{ head_sha: sha, head_branch: 'main', event: 'push', run_number: 1, status: 'completed', conclusion: 'success' }],
    artifacts: ['release-macos-x64', 'release-macos-arm64', 'release-windows', 'release-linux'].map((name, index) => ({ id: index + 20, name, expired: false, size_in_bytes: 100, digest: `sha256:${'b'.repeat(64)}` })),
  };
}

describe('capacity-only signed release recovery', () => {
  it('pins the exact app commit and immutable artifact IDs without rebuilding or retagging', () => {
    expect(validateRecoveryEvidence(fixture(), now)).toEqual({ tag: 'v0.57.0', version: '0.57.0', source_sha: sha, source_run_id: '100', artifact_ids: '20,21,22,23', arm64_artifact_id: '21' });
  });
  it.each(['0', '-1', '1; echo secret', '100\n', '1/../../', '9007199254740992'])('rejects an unsafe run ID: %j', value => {
    expect(() => recoveryRunId(value)).toThrow();
  });
  it('rejects changed tags, fork runs, other workflows, stale evidence and mismatching packages', () => {
    for (const mutate of [
      (f: ReturnType<typeof fixture>) => { f.run.head_sha = 'c'.repeat(40); },
      (f: ReturnType<typeof fixture>) => { f.run.head_repository.full_name = 'attacker/fork'; },
      (f: ReturnType<typeof fixture>) => { f.run.path = '.github/workflows/ci.yml'; },
      (f: ReturnType<typeof fixture>) => { f.run.event = 'pull_request'; },
      (f: ReturnType<typeof fixture>) => { f.run.head_branch = 'main'; },
      (f: ReturnType<typeof fixture>) => { f.run.created_at = '2026-11-01T00:00:00Z'; },
      (f: ReturnType<typeof fixture>) => { f.packageVersion = '0.58.0'; },
    ]) { const f = fixture(); mutate(f); expect(() => validateRecoveryEvidence(f, now)).toThrow(); }
  });
  it('requires every platform and exact-source main CI to have passed', () => {
    for (let index = 0; index < 5; index++) {
      const f = fixture(); f.jobs[index].conclusion = 'failure';
      expect(() => validateRecoveryEvidence(f, now)).toThrow();
    }
    const missing = fixture(); missing.jobs.splice(2, 1);
    expect(() => validateRecoveryEvidence(missing, now)).toThrow();
    const ci = fixture(); ci.ciRuns[0].head_sha = 'c'.repeat(40);
    expect(() => validateRecoveryEvidence(ci, now)).toThrow();
    const newer = fixture(); newer.ciRuns.push({ ...newer.ciRuns[0], run_number: 2, conclusion: 'failure' });
    expect(() => validateRecoveryEvidence(newer, now)).toThrow();
  });
  it('never replaces a native test failure or a cancellation after execution with another OS', () => {
    const executed = fixture(); executed.nativeJob.steps.push({ name: 'Execute voice', conclusion: 'failure' });
    expect(() => validateRecoveryEvidence(executed, now)).toThrow();
    const failed = fixture(); failed.nativeJob.conclusion = 'failure';
    expect(() => validateRecoveryEvidence(failed, now)).toThrow();
    const unrelated = fixture(); unrelated.annotations = [{ message: 'Cancelled by the owner' }];
    expect(() => validateRecoveryEvidence(unrelated, now)).toThrow();
    const assigned = fixture(); assigned.nativeJob.runner_id = 10;
    expect(() => validateRecoveryEvidence(assigned, now)).toThrow();
  });
  it('rejects expired, missing, ambiguous, oversized or unverified archives and public releases', () => {
    for (const mutate of [
      (f: ReturnType<typeof fixture>) => { f.artifacts[0].expired = true; },
      (f: ReturnType<typeof fixture>) => { f.artifacts[0].digest = ''; },
      (f: ReturnType<typeof fixture>) => { f.artifacts[0].size_in_bytes = 6 * 1024 ** 3; },
      (f: ReturnType<typeof fixture>) => { f.artifacts.pop(); },
      (f: ReturnType<typeof fixture>) => { f.artifacts[0] = { ...f.artifacts[1] }; },
      (f: ReturnType<typeof fixture>) => { f.release = { draft: false }; },
    ]) { const f = fixture(); mutate(f); expect(() => validateRecoveryEvidence(f, now)).toThrow(); }
  });
  it('keeps the original native execution and publisher commands behind mandatory gates', () => {
    const original = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
    const recovery = parse(readFileSync('.github/workflows/recover-release.yml', 'utf8'));
    expect(Object.keys(recovery.on)).toEqual(['workflow_dispatch']);
    const native = recovery.jobs['verify-macos-arm64-voice'];
    expect(native['runs-on']).toBe('macos-26');
    expect(native.needs).toBe('validate');
    expect(native['continue-on-error']).toBeUndefined();
    const step = (job: any, name: string) => job.steps.find((item: any) => item.name === name);
    expect(step(native, 'Execute voice from the signed ARM64 package').run).toBe(step(original.jobs['verify-macos-arm64-voice'], 'Execute voice from the signed ARM64 package').run);
    const download = step(native, 'Download signed Apple Silicon installer').with;
    expect(download['artifact-ids']).toContain('outputs.arm64_artifact_id');
    expect(download['merge-multiple']).toBe(true);
    expect(download['digest-mismatch']).toBe('error');
    expect(recovery.jobs.publish.needs).toEqual(['validate', 'verify-macos-arm64-voice']);
    expect(recovery.jobs.publish.if).toBeUndefined();
    expect(recovery.jobs.publish['continue-on-error']).toBeUndefined();
    for (const name of ['Validate installers and update manifests', 'Prepare release notes', 'Publish verified release']) {
      expect(step(recovery.jobs.publish, name).run).toBe(step(original.jobs.publish, name).run);
    }
    expect(step(recovery.jobs.publish, 'Download packaged artifacts').with['artifact-ids']).toContain('outputs.artifact_ids');
    expect(step(recovery.jobs.publish, 'Recheck the annotated tag before publication').run).toContain('test "$target" = "$SOURCE_SHA"');
  });
});
