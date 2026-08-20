import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, isAbsolute } from 'node:path';

import { resolveNpmBin } from '../lib/resolve-npm.mjs';

test('resolveNpmBin finds npm on the real PATH', () => {
  const result = resolveNpmBin('npm');
  assert.ok(result !== null, 'expected npm to be found on PATH');
  assert.equal(typeof result, 'string');
  assert.ok(isAbsolute(result), `expected absolute path, got: ${result}`);
});

test('resolveNpmBin finds npx on the real PATH', () => {
  const result = resolveNpmBin('npx');
  assert.ok(result !== null, 'expected npx to be found on PATH');
  assert.equal(typeof result, 'string');
  assert.ok(isAbsolute(result), `expected absolute path, got: ${result}`);
});

test('empty PATH component is excluded (cwd shadow prevention)', () => {
  const saved = process.env.PATH;
  const savedCwd = process.cwd();
  const tmpDir = mkdtempSync(join(tmpdir(), 'resolve-npm-'));
  try {
    // Create a fake npm in the temp dir and chdir there so that an empty PATH
    // component (which resolves to cwd) would find it.
    const fakeNpm = join(tmpDir, 'npm');
    writeFileSync(fakeNpm, '#!/bin/sh\necho fake\n');
    chmodSync(fakeNpm, 0o755);
    process.chdir(tmpDir);

    // Find the real npm directory
    const realNpmDir = dirname(resolveNpmBin('npm'));

    // Set PATH with an empty component first (resolves to cwd), then the real npm dir
    process.env.PATH = `:${realNpmDir}`;
    const result = resolveNpmBin('npm');
    assert.ok(result !== null, 'expected npm to still be found');
    assert.ok(isAbsolute(result), `expected absolute path, got: ${result}`);
    assert.ok(!result.startsWith(tmpDir), 'should not resolve from cwd via empty PATH component');
  } finally {
    process.chdir(savedCwd);
    process.env.PATH = saved;
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('relative PATH component is excluded', () => {
  const saved = process.env.PATH;
  const tmpDir = mkdtempSync(join(tmpdir(), 'resolve-npm-'));
  try {
    // Create a fake npm in a relative-looking directory
    const fakeNpm = join(tmpDir, 'npm');
    writeFileSync(fakeNpm, '#!/bin/sh\necho fake\n');
    chmodSync(fakeNpm, 0o755);

    // Find the real npm directory
    const realNpmDir = dirname(resolveNpmBin('npm'));

    // Set PATH with a relative component first, then the real npm dir
    process.env.PATH = `./bin:${realNpmDir}`;
    const result = resolveNpmBin('npm');
    assert.ok(result !== null, 'expected npm to still be found');
    assert.ok(isAbsolute(result), `expected absolute path, got: ${result}`);
    assert.ok(
      result.startsWith(realNpmDir),
      `expected result from real dir (${realNpmDir}), got: ${result}`,
    );
  } finally {
    process.env.PATH = saved;
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('directory shadow is rejected', () => {
  const saved = process.env.PATH;
  const tmpDir = mkdtempSync(join(tmpdir(), 'resolve-npm-dirshadow-'));
  try {
    // Create a directory named 'npm' — it carries the execute bit on Unix
    // but must not be accepted as a binary.
    mkdirSync(join(tmpDir, 'npm'), { recursive: true });
    process.env.PATH = tmpDir;
    const result = resolveNpmBin('npm');
    assert.strictEqual(result, null, 'directory named npm must not be selected');
  } finally {
    process.env.PATH = saved;
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('returns null when not found', () => {
  const saved = process.env.PATH;
  const tmpDir = mkdtempSync(join(tmpdir(), 'resolve-npm-empty-'));
  try {
    // Point PATH at an empty directory — npm won't be there
    process.env.PATH = tmpDir;
    const result = resolveNpmBin('npm');
    assert.equal(result, null);
  } finally {
    process.env.PATH = saved;
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
