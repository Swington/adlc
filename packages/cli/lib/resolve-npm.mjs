import { accessSync, existsSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

/**
 * Resolve a binary (e.g. `npm`, `npx`) to a trusted absolute path by walking
 * only the safe entries in `$PATH`.  Entries that are empty strings or relative
 * paths are silently skipped — they can be exploited to hijack execution via cwd
 * or other attacker-controlled directories.
 *
 * @param {string} binName  The binary name to look up (e.g. `'npm'`).
 * @returns {string | null}  Absolute path to the first match, or `null`.
 */
export function resolveNpmBin(binName) {
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(delimiter).filter(d => d !== '' && isAbsolute(d));
  const isWin = process.platform === 'win32';
  // Intentionally scoped to npm/npx: only .cmd and .exe are checked on Windows,
  // matching npm's actual shim layout. Full PATHEXT coverage (e.g. .bat, .com)
  // is not needed here and would widen the scope unnecessarily.
  const names = isWin ? [binName + '.cmd', binName + '.exe', binName] : [binName];
  for (const dir of dirs) {
    for (const name of names) {
      const fullPath = join(dir, name);
      try {
        if (isWin) {
          if (existsSync(fullPath)) {
            if (!statSync(fullPath).isFile()) continue;
            return fullPath;
          }
        } else {
          accessSync(fullPath, constants.X_OK);
          if (!statSync(fullPath).isFile()) continue;
          return fullPath;
        }
      } catch {
        // not found in this directory, continue
      }
    }
  }
  return null;
}
