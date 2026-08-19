/**
 * Resolve a bare executable name (e.g. 'npm', 'npx') to an absolute path using
 * only TRUSTED PATH entries — absolute, non-empty directory components.
 *
 * Motivation (issue #421): four spawn sites used bare command names resolved via
 * ambient PATH, letting a malicious repo-local executable shadow npm/npx when the
 * working directory contained a relative or empty PATH entry (which resolves to
 * cwd). This module eliminates that class of attack by:
 *   1. Filtering PATH to absolute entries only
 *   2. Verifying the candidate is a regular file (not a directory or symlink to one)
 *   3. Failing closed when resolution fails (throws rather than returning a bare name)
 *
 * On Windows, PATHEXT extensions (.cmd, .bat, .exe, .com) are appended during
 * resolution — without ever setting `shell: true`, which would expose arguments to
 * cmd.exe interpolation.
 */

import { realpathSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

const IS_WINDOWS = process.platform === 'win32';

/**
 * The PATHEXT extensions Node/Windows use to locate executables when no extension
 * is given. On non-Windows platforms, executables have no implicit extension.
 */
function pathExtensions() {
  if (!IS_WINDOWS) return [''];
  const raw = process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD';
  return ['', ...raw.split(';').filter(Boolean).map((e) => e.toLowerCase())];
}

/**
 * Returns true when `filePath` is a regular file (or a symlink that resolves to
 * a regular file). Directories and dangling symlinks are rejected.
 */
function isRegularFile(filePath) {
  try {
    // Follow symlinks: a symlink to a directory must still be rejected.
    const stat = statSync(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

/**
 * Filter PATH entries to only absolute, non-empty components. Relative and empty
 * entries resolve to cwd, which is exactly the repo-local hijack vector.
 */
function trustedPathDirs(pathEnv) {
  if (!pathEnv) return [];
  return pathEnv
    .split(delimiter)
    .filter((entry) => entry.length > 0 && isAbsolute(entry));
}

/**
 * Resolve a bare command name to an absolute path.
 *
 * @param {string} name  The executable name (e.g. 'npm', 'npx').
 * @param {object} [options]
 * @param {string} [options.pathEnv]  Override for process.env.PATH (testing).
 * @param {(path: string) => boolean} [options.isFile]  Override file check (testing).
 * @returns {string} The absolute path to the executable.
 * @throws {Error} If the executable cannot be resolved safely.
 */
export function resolveExecutable(name, options = {}) {
  if (!name || typeof name !== 'string') {
    throw new Error('resolveExecutable: name must be a non-empty string');
  }

  // If the caller already supplied an absolute path, validate it and pass through.
  if (isAbsolute(name)) {
    const fileCheck = options.isFile ?? isRegularFile;
    if (!fileCheck(name)) {
      throw new Error(
        `resolveExecutable: absolute path "${name}" is not a regular file`
      );
    }
    return name;
  }

  // Reject anything that looks like a relative path (contains a separator).
  // Only bare names should be resolved via PATH.
  if (name.includes('/') || (IS_WINDOWS && name.includes('\\'))) {
    throw new Error(
      `resolveExecutable: relative path "${name}" is not allowed — supply an absolute path or a bare name`
    );
  }

  const pathEnv = options.pathEnv ?? process.env.PATH ?? '';
  const fileCheck = options.isFile ?? isRegularFile;
  const extensions = pathExtensions();
  const dirs = trustedPathDirs(pathEnv);

  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = join(dir, name + ext);
      if (fileCheck(candidate)) {
        return candidate;
      }
    }
  }

  throw new Error(
    `resolveExecutable: "${name}" not found in any absolute PATH entry`
  );
}
