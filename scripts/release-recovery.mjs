import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const execute = promisify(execFile);
const repository = 'beeblock/orkestrai';
const artifactsRequired = ['release-macos-x64', 'release-macos-arm64', 'release-windows', 'release-linux'];
const buildsRequired = ['Validate release tag', 'Build macOS (x64)', 'Build macOS (arm64)', 'Build Windows (x64)', 'Build Linux (x64)'];

export function recoveryRunId(value) {
  assert.equal(typeof value, 'string');
  assert.match(value, /^[1-9]\d{0,15}$/);
  assert.ok(Number.isSafeInteger(Number(value)), 'Invalid source run ID');
  assert.equal(String(Number(value)), value);
  return value;
}

/** Only recover unexecuted hosted-runner acquisition failures, never a failed native test. */
export function validateRecoveryEvidence(evidence, now = Date.now()) {
  const { tag, sourceSha, packageVersion, run, jobs, nativeJob, annotations, artifacts, ciRuns, release } = evidence;
  assert.match(tag, /^v\d+\.\d+\.\d+$/);
  assert.ok(tag.length <= 64 && tag.trim() === tag);
  assert.match(sourceSha, /^[a-f0-9]{40}$/);
  assert.equal(sourceSha.length, 40);
  assert.equal(packageVersion, tag.slice(1), 'Tag/package mismatch');
  assert.equal(run.repository?.full_name, repository);
  assert.equal(run.head_repository?.full_name, repository);
  assert.equal(run.path, '.github/workflows/release.yml');
  assert.equal(run.event, 'push');
  assert.equal(run.head_branch, tag);
  assert.equal(run.head_sha, sourceSha);
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'failure');
  assert.ok(Number.isSafeInteger(run.id) && run.id > 0);
  const created = Date.parse(run.created_at);
  assert.ok(Number.isFinite(created) && created <= now + 60_000 && created >= now - 7 * 86400_000, 'Source run is outside artifact retention');
  assert.ok(release === null || release.draft === true, 'A public release is immutable');
  assert.ok(Array.isArray(jobs) && jobs.length <= 100);
  for (const name of buildsRequired) {
    const matches = jobs.filter(job => job.name === name);
    assert.equal(matches.length, 1, `Missing/ambiguous build: ${name}`);
    assert.equal(matches[0].status, 'completed');
    assert.equal(matches[0].conclusion, 'success', `Build not approved: ${name}`);
  }
  const pending = jobs.filter(job => job.name === 'Verify packaged voice on Apple Silicon');
  assert.equal(pending.length, 1);
  assert.equal(nativeJob.id, pending[0].id);
  assert.equal(nativeJob.name, 'Verify packaged voice on Apple Silicon');
  assert.equal(nativeJob.status, 'completed');
  assert.equal(nativeJob.conclusion, 'cancelled');
  assert.equal(nativeJob.runner_id, 0);
  assert.equal(nativeJob.runner_name, '');
  assert.ok(Array.isArray(nativeJob.steps) && nativeJob.steps.length === 0, 'Native code already ran; review its failure instead');
  assert.ok(Array.isArray(annotations) && annotations.length <= 100);
  assert.ok(annotations.some(item => typeof item.message === 'string' && item.message.length <= 4096
    && /not acquired by Runner of type hosted/.test(item.message)), 'No hosted-runner acquisition failure');
  assert.ok(Array.isArray(ciRuns) && ciRuns.length <= 100);
  const matchingCi = ciRuns.filter(item => item.head_sha === sourceSha && item.head_branch === 'main' && item.event === 'push');
  assert.ok(matchingCi.every(item => Number.isSafeInteger(item.run_number) && item.run_number > 0));
  const ci = matchingCi.sort((a, b) => b.run_number - a.run_number)[0];
  assert.ok(ci && ci.status === 'completed' && ci.conclusion === 'success', 'Exact source CI has not passed');
  assert.equal(artifacts.length, artifactsRequired.length);
  for (const name of artifactsRequired) {
    const matches = artifacts.filter(item => item.name === name);
    assert.equal(matches.length, 1, `Missing/ambiguous artifact: ${name}`);
    const artifact = matches[0];
    assert.equal(artifact.expired, false);
    assert.ok(Number.isSafeInteger(artifact.id) && artifact.id > 0);
    assert.ok(Number.isSafeInteger(artifact.size_in_bytes) && artifact.size_in_bytes > 0 && artifact.size_in_bytes <= 5 * 1024 ** 3);
    assert.match(artifact.digest, /^sha256:[a-f0-9]{64}$/);
    assert.equal(artifact.digest.length, 71);
  }
  return { tag, version: tag.slice(1), source_sha: sourceSha, source_run_id: String(run.id),
    artifact_ids: artifactsRequired.map(name => artifacts.find(item => item.name === name).id).join(','),
    arm64_artifact_id: String(artifacts.find(item => item.name === 'release-macos-arm64').id) };
}

async function ghJson(endpoint, allowMissing = false) {
  try {
    const result = await execute('gh', ['api', `repos/${repository}/${endpoint}`], { maxBuffer: 2 * 1024 * 1024 });
    return JSON.parse(result.stdout);
  } catch (error) {
    if (allowMissing && /\(HTTP 404\)/.test(error.stderr ?? '')) {
      const body = JSON.parse(error.stdout);
      if (body.message === 'Not Found') return null;
    }
    throw error;
  }
}

export async function inspectReleaseRecovery(runId, tag) {
  recoveryRunId(runId);
  assert.match(tag, /^v\d+\.\d+\.\d+$/);
  assert.ok(tag.length <= 64 && tag.trim() === tag);
  const ref = await ghJson(`git/ref/tags/${tag}`);
  assert.equal(ref.object.type, 'tag', 'Expected an annotated release tag');
  assert.match(ref.object.sha, /^[a-f0-9]{40}$/);
  assert.equal(ref.object.sha.length, 40);
  const annotated = await ghJson(`git/tags/${ref.object.sha}`);
  assert.equal(annotated.object.type, 'commit');
  const sourceSha = annotated.object.sha;
  assert.match(sourceSha, /^[a-f0-9]{40}$/);
  const [run, page, artifactPage, ciPage, release, manifest] = await Promise.all([
    ghJson(`actions/runs/${runId}`), ghJson(`actions/runs/${runId}/jobs?filter=latest&per_page=100`),
    ghJson(`actions/runs/${runId}/artifacts?per_page=100`),
    ghJson(`actions/workflows/ci.yml/runs?head_sha=${sourceSha}&event=push&per_page=100`),
    ghJson(`releases/tags/${tag}`, true), ghJson(`contents/package.json?ref=${sourceSha}`),
  ]);
  assert.equal(String(run.id), runId);
  assert.ok(page.total_count <= 100 && artifactPage.total_count <= 100 && ciPage.total_count <= 100, 'Evidence requires pagination; refusing a partial result');
  assert.equal(manifest.encoding, 'base64');
  assert.ok(typeof manifest.content === 'string' && manifest.content.length <= 1024 * 1024);
  const packageVersion = JSON.parse(Buffer.from(manifest.content, 'base64').toString('utf8')).version;
  const candidate = page.jobs.find(job => job.name === 'Verify packaged voice on Apple Silicon');
  assert.ok(candidate && Number.isSafeInteger(candidate.id) && candidate.id > 0);
  const nativeJob = await ghJson(`actions/jobs/${candidate.id}`);
  const annotations = await ghJson(`check-runs/${candidate.id}/annotations?per_page=100`);
  return validateRecoveryEvidence({ tag, sourceSha, packageVersion, run, jobs: page.jobs, nativeJob,
    annotations, artifacts: artifactPage.artifacts, ciRuns: ciPage.workflow_runs, release });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [runId, tag] = process.argv.slice(2);
  const outputs = await inspectReleaseRecovery(runId, tag);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT,
    Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join(''));
  console.log(`Verified capacity-only recovery of ${outputs.tag} at ${outputs.source_sha} from run ${outputs.source_run_id}.`);
}
