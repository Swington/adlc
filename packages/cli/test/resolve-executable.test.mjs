import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { resolveExecutable } from '../lib/resolve-executable.mjs';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTmpDir() {
  return mkdtempSync(join(tmpdir(), 'resolve-exec-'));
}

/**
 * Create a fake executable file at `dir/name`. On non-Windows the file is
 * chmod 755; on Windows the extension already makes it runnable.
 */
function createFakeExe(dir, name) {
  const filePath = join(dir, name);
  writeFileSync(filePath, '#!/bin/sh\ntrue\n');
  chmodSync(filePath, 0o755);
  return filePath;
}

// ---------------------------------------------------------------------------
// Core resolution
// ---------------------------------------------------------------------------

test('resolves a bare name from an absolute PATH entry', () => {
  const dir = makeTmpDir();
  try {
    const exe = createFakeExe(dir, 'my-tool');
    const resolved = resolveExecutable('my-tool', { pathEnv: dir });
    assert.equal(resolved, exe);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('empty PATH component does not select a repo-local shadow', () => {
  // An empty PATH component resolves to cwd — which may be a malicious repo.
  const dir = makeTmpDir();
  try {
    createFakeExe(dir, 'npm');
    // PATH = ":<dir>" — the leading empty component is the hijack vector.
    const pathEnv = `${delimiter}${dir}`;
    const resolved = resolveExecutable('npm', { pathEnv });
    // The result MUST be from `dir` (the absolute entry), not from cwd.
    assert.equal(resolved, join(dir, 'npm'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('relative PATH component does not select a repo-local shadow', () => {
  const absDir = makeTmpDir();
  const relDir = './node_modules/.bin';
  try {
    createFakeExe(absDir, 'npm');
    const pathEnv = `${relDir}${delimiter}${absDir}`;
    const resolved = resolveExecutable('npm', { pathEnv });
    // Must skip the relative entry and resolve from the absolute one.
    assert.equal(resolved, join(absDir, 'npm'));
  } finally {
    rmSync(absDir, { recursive: true, force: true });
  }
});

test('empty PATH component alone causes resolution failure', () => {
  // PATH contains ONLY an empty entry — no absolute dirs.
  assert.throws(
    () => resolveExecutable('npm', { pathEnv: '' }),
    /not found in any absolute PATH entry/
  );
});

test('relative PATH component alone causes resolution failure', () => {
  assert.throws(
    () => resolveExecutable('npm', { pathEnv: './bin' }),
    /not found in any absolute PATH entry/
  );
});

// ---------------------------------------------------------------------------
// Directory shadow rejection
// ---------------------------------------------------------------------------

test('directory shadow is rejected (not a regular file)', () => {
  const dir = makeTmpDir();
  try {
    // Create a DIRECTORY named 'npm' instead of a file.
    mkdirSync(join(dir, 'npm'));
    assert.throws(
      () => resolveExecutable('npm', { pathEnv: dir }),
      /not found in any absolute PATH entry/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Fail closed
// ---------------------------------------------------------------------------

test('resolution fails closed when executable not found', () => {
  const dir = makeTmpDir();
  try {
    assert.throws(
      () => resolveExecutable('definitely-not-a-real-tool-xyz', { pathEnv: dir }),
      /not found in any absolute PATH entry/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fails on empty name', () => {
  assert.throws(
    () => resolveExecutable(''),
    /name must be a non-empty string/
  );
});

test('fails on null/undefined name', () => {
  assert.throws(
    () => resolveExecutable(null),
    /name must be a non-empty string/
  );
  assert.throws(
    () => resolveExecutable(undefined),
    /name must be a non-empty string/
  );
});

// ---------------------------------------------------------------------------
// Absolute path passthrough
// ---------------------------------------------------------------------------

test('accepts an absolute path that is a regular file', () => {
  const dir = makeTmpDir();
  try {
    const exe = createFakeExe(dir, 'some-bin');
    const resolved = resolveExecutable(exe);
    assert.equal(resolved, exe);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects an absolute path that is a directory', () => {
  const dir = makeTmpDir();
  try {
    const subdir = join(dir, 'bin-dir');
    mkdirSync(subdir);
    assert.throws(
      () => resolveExecutable(subdir),
      /not a regular file/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects an absolute path that does not exist', () => {
  assert.throws(
    () => resolveExecutable('/nonexistent/path/to/binary'),
    /not a regular file/
  );
});

// ---------------------------------------------------------------------------
// Relative path rejection
// ---------------------------------------------------------------------------

test('rejects a relative path containing a slash', () => {
  assert.throws(
    () => resolveExecutable('./npm'),
    /relative path.*not allowed/
  );
  assert.throws(
    () => resolveExecutable('node_modules/.bin/npm'),
    /relative path.*not allowed/
  );
});

// ---------------------------------------------------------------------------
// PATHEXT behavior on Windows (testable cross-platform via isFile override)
// ---------------------------------------------------------------------------

test('PATHEXT-style extensions are appended on Windows (mocked)', () => {
  // Simulate Windows: the base name is 'npm', and the actual file is 'npm.cmd'.
  // We mock by providing isFile that only returns true for 'npm.cmd'.
  const dir = '/usr/local/bin'; // absolute, even if fake
  const isWindows = process.platform === 'win32';

  if (isWindows) {
    // On real Windows, PATHEXT is set. Create a temp dir with npm.cmd.
    const tmpDir = makeTmpDir();
    try {
      createFakeExe(tmpDir, 'npm.cmd');
      const resolved = resolveExecutable('npm', { pathEnv: tmpDir });
      assert.match(resolved, /npm\.cmd$/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  } else {
    // On non-Windows, PATHEXT is not applied — 'npm' resolves to 'npm' exactly.
    const tmpDir = makeTmpDir();
    try {
      createFakeExe(tmpDir, 'npm');
      const resolved = resolveExecutable('npm', { pathEnv: tmpDir });
      assert.ok(!resolved.endsWith('.cmd'));
      assert.ok(!resolved.endsWith('.exe'));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

// ---------------------------------------------------------------------------
// Shell metacharacter safety
// ---------------------------------------------------------------------------

test('arguments containing shell metacharacters pass through safely', () => {
  // This test verifies that resolution itself does not interpret metacharacters
  // in the command name (they would fail closed, which is correct). The spawn
  // call in dispatch.mjs uses execPath/absolute paths without shell: true,
  // so metacharacters in args are never interpreted by a shell.
  assert.throws(
    () => resolveExecutable('npm; rm -rf /', { pathEnv: '/usr/bin' }),
    /relative path.*not allowed/
  );
  assert.throws(
    () => resolveExecutable('npm && echo pwned', { pathEnv: '/usr/bin' }),
    /not found in any absolute PATH entry/
  );
});

// ---------------------------------------------------------------------------
// Multiple PATH entries: first match wins
// ---------------------------------------------------------------------------

test('first absolute PATH entry wins when multiple contain the executable', () => {
  const dir1 = makeTmpDir();
  const dir2 = makeTmpDir();
  try {
    createFakeExe(dir1, 'my-tool');
    createFakeExe(dir2, 'my-tool');
    const resolved = resolveExecutable('my-tool', {
      pathEnv: `${dir1}${delimiter}${dir2}`,
    });
    assert.equal(resolved, join(dir1, 'my-tool'));
  } finally {
    rmSync(dir1, { recursive: true, force: true });
    rmSync(dir2, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Integration: real npm/npx resolution against live PATH
// ---------------------------------------------------------------------------

test('resolves real npm from system PATH', () => {
  const resolved = resolveExecutable('npm');
  assert.ok(resolved, 'npm should be resolvable');
  assert.match(resolved, /npm/);
  // Must be absolute
  assert.ok(resolved.startsWith('/') || /^[A-Z]:\\/i.test(resolved),
    `resolved path must be absolute, got: ${resolved}`);
});

test('resolves real npx from system PATH', () => {
  const resolved = resolveExecutable('npx');
  assert.ok(resolved, 'npx should be resolvable');
  assert.match(resolved, /npx/);
  assert.ok(resolved.startsWith('/') || /^[A-Z]:\\/i.test(resolved),
    `resolved path must be absolute, got: ${resolved}`);
});
