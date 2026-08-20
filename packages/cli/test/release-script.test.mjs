import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { packagePublishOrder, repinInternalDependencies } from '../../../scripts/release.mjs';

test('release publish order keeps core first and cli last', () => {
  assert.deepEqual(
    packagePublishOrder(['spec-lint', 'cli', 'core', 'runner', 'behavior-diff']),
    ['core', 'behavior-diff', 'runner', 'spec-lint', 'cli']
  );
});

test('release repins every internal @adlc dependency kind', () => {
  const original = {
    name: '@adlc/cli',
    version: '1.0.2',
    dependencies: {
      '@adlc/core': '1.0.2',
      '@adlc/spec-lint': '1.0.2',
      chalk: '^5.0.0',
    },
    devDependencies: {
      '@adlc/runner': '1.0.2',
    },
    peerDependencies: {
      '@adlc/prosecute': '1.0.2',
    },
    optionalDependencies: {
      '@adlc/rails-guard': '1.0.2',
    },
  };

  const next = repinInternalDependencies(original, '1.1.0');

  assert.equal(next.version, '1.1.0');
  assert.equal(next.dependencies['@adlc/core'], '1.1.0');
  assert.equal(next.dependencies['@adlc/spec-lint'], '1.1.0');
  assert.equal(next.devDependencies['@adlc/runner'], '1.1.0');
  assert.equal(next.peerDependencies['@adlc/prosecute'], '1.1.0');
  assert.equal(next.optionalDependencies['@adlc/rails-guard'], '1.1.0');
  assert.equal(next.dependencies.chalk, '^5.0.0');
  assert.equal(original.version, '1.0.2');
});

test('release.mjs can resolve npm to an absolute path via resolveNpmBin', async () => {
  const { resolveNpmBin } = await import('../../../packages/cli/lib/resolve-npm.mjs');
  const npmPath = resolveNpmBin('npm');
  assert.ok(npmPath, 'npm should be resolvable');
  assert.ok(path.isAbsolute(npmPath), 'resolved npm path should be absolute');
});

test('resolveNpmBin returns null when npm is not on a trusted PATH (fail-closed)', async () => {
  const { resolveNpmBin } = await import('../../../packages/cli/lib/resolve-npm.mjs');
  const saved = process.env.PATH;
  try {
    // Set PATH to a directory that has no npm — resolution must return null
    process.env.PATH = '/nonexistent-dir-for-test';
    const result = resolveNpmBin('npm');
    assert.equal(result, null, 'must return null when npm is not found');
  } finally {
    process.env.PATH = saved;
  }
});
