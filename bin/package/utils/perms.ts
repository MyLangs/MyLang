import { PermissionCodeError } from "../../../src/errors/runtime/PermissionError";
import { security, integrity, parseSecurityFlags } from "../../../src/security";

function isResourceLimit(err: unknown): boolean {
  const limits: string[] = [
    PermissionCodeError.TimeLimitExceeded,
    PermissionCodeError.MemoryLimitExceeded,
    PermissionCodeError.ResourceLimitExceeded,
  ];

  // The error may arrive wrapped: a limit reached inside an assignment or a call comes
  // back as that expression's error with the original underneath, so the chain has to be
  // walked rather than only its first link examined.
  let current: any = err;

  for (let depth = 0; current && depth < 10; depth++) {
    if (limits.includes(current.code)) return true;

    if (typeof current.message === "string") {
      for (const code of limits) {
        if (current.message.includes(code)) return true;
      }
    }

    current = current.cause ?? current.error ?? null;
  }

  return false;
}

/** Install the policy described by the flags. Called once per execution. */
function applySecurity(base: string, options: Record<string, any>) {
  const { permissions, limits, counters, used } = parseSecurityFlags(options, {
    base,
  });

  security.configure(permissions, limits, counters);

  integrity.configure(base, Boolean(options.frozen));

  if (options.frozen) used.push("--frozen");

  if (options.verbose && used.length > 0) {
    console.error(`\x1b[90msecurity: ${used.join(" ")}\x1b[0m`);
  }
}

/**
 * Write `mylang.lock` when a remote import was recorded during the run.
 * A failure here is reported and does not change the program's own outcome.
 */
function saveLockFile(verbose: boolean) {
  try {
    const written = integrity.flush();

    if (written && verbose) {
      console.error(`\x1b[90mrecorded remote imports in ${written}\x1b[0m`);
    }
  } catch (error) {
    console.error(
      `\x1b[33mcould not write mylang.lock: ${(error as Error)?.message ?? error}\x1b[0m`,
    );
  }
}

export { isResourceLimit, applySecurity, saveLockFile };
