import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  runStaticIntegrityChecks,
  computeWorkspaceFingerprint,
} from '../scripts/verify-release-integrity.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);

function runHook(relScriptPath, stdinObj) {
  const res = spawnSync(process.execPath, [path.join(ROOT, relScriptPath)], {
    cwd: path.join(ROOT, '.agents'),
    input: JSON.stringify(stdinObj),
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, `${relScriptPath} exited with ${res.status}: ${res.stderr}`);
  return JSON.parse(res.stdout.trim());
}

test('Deterministic release, workflow, asset, version & import integrity checks pass with zero errors', () => {
  const errs = runStaticIntegrityChecks();
  assert.deepEqual(errs, [], `Expected 0 static integrity errors, got:\n${errs.join('\n')}`);

  const fp1 = computeWorkspaceFingerprint();
  const fp2 = computeWorkspaceFingerprint();
  assert.equal(fp1.length, 64);
  assert.equal(fp1, fp2, 'Workspace SHA-256 fingerprint must be deterministic');
});

test('Git hooks (pre-commit, pre-push) and Antigravity .agents/hooks.json are installed and contract-compliant', () => {
  const preCommit = path.join(ROOT, 'scripts/git-hooks/pre-commit');
  const prePush = path.join(ROOT, 'scripts/git-hooks/pre-push');
  assert.ok(fs.existsSync(preCommit), 'pre-commit hook exists');
  assert.ok(fs.existsSync(prePush), 'pre-push hook exists');
  assert.match(fs.readFileSync(preCommit, 'utf8'), /verify-release-integrity\.mjs/);
  assert.match(fs.readFileSync(prePush, 'utf8'), /verify-release-integrity\.mjs --full-gate/);

  const hooksJson = JSON.parse(fs.readFileSync(path.join(ROOT, '.agents/hooks.json'), 'utf8'));
  const guard = hooksJson['deterministic-release-guard'];
  assert.ok(guard, 'deterministic-release-guard defined in .agents/hooks.json');
  assert.ok(Array.isArray(guard.PreToolUse) && guard.PreToolUse[0].matcher === 'run_command');
  assert.ok(Array.isArray(guard.PreToolUse[0].hooks), 'PreToolUse uses grouped matcher + hooks structure');
  assert.ok(Array.isArray(guard.Stop) && typeof guard.Stop[0].command === 'string', 'Stop uses flat handler structure');
});

test('Antigravity PreToolUse & Stop hooks deterministically block --no-verify and --set-env-vars while allowing normal commands', () => {
  // 1) Block git push --no-verify
  const denyNoVerifyPush = runHook('.agents/hooks/pre-tool-guard.mjs', {
    toolCall: {
      name: 'run_command',
      args: { CommandLine: 'git push origin main --no-verify', Cwd: ROOT },
    },
  });
  assert.equal(denyNoVerifyPush.decision, 'deny');
  assert.match(denyNoVerifyPush.reason, /--no-verify/);

  // 2) Block git commit -n
  const denyShortNoVerify = runHook('.agents/hooks/pre-tool-guard.mjs', {
    toolCall: {
      name: 'run_command',
      args: { CommandLine: 'git commit -n -m "skip hooks"', Cwd: ROOT },
    },
  });
  assert.equal(denyShortNoVerify.decision, 'deny');

  // 3) Block destructive --set-env-vars on gcloud run deploy
  const denySetEnvVars = runHook('.agents/hooks/pre-tool-guard.mjs', {
    toolCall: {
      name: 'run_command',
      args: { CommandLine: 'gcloud alpha run deploy my-app --source . --set-env-vars FOO=bar', Cwd: ROOT },
    },
  });
  assert.equal(denySetEnvVars.decision, 'deny');
  assert.match(denySetEnvVars.reason, /--update-env-vars/);

  // 4) Allow normal read/test commands immediately
  const allowStatus = runHook('.agents/hooks/pre-tool-guard.mjs', {
    toolCall: {
      name: 'run_command',
      args: { CommandLine: 'git status -s', Cwd: ROOT },
    },
  });
  assert.equal(allowStatus.decision, 'allow');

  // 5) Stop hook never loops when continuationActive is true
  const stopNoLoop = runHook('.agents/hooks/stop-gate.mjs', {
    terminationReason: 'NO_TOOL_CALL',
    continuationActive: true,
  });
  assert.equal(stopNoLoop.decision, 'allow');
});
