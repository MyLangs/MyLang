declare global {
  interface MyLangJSON {
    name?: string;
    version?: string;
    description?: string;
    author?: string | { name?: string; email?: string; url?: string };
    license?: string;
    repository?: string | { url?: string };
    homepage?: string;
    keywords?: string[];
    main?: string;
    bin?: string | Record<string, string>;
    entry?: string;
    env?: string | string[];
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    engines?: Record<string, string>;
  }

  interface LinkResult {
    linked: string[];
    skipped: { name: string; reason: string }[];
  }

  interface Shim {
    label: string;
    entry: string | null;
  }

  interface FoundBin {
    name: string;
    label: string;
    entry: string;
    dir: string;
    global: boolean;
  }

  interface InitOptions {
    yes?: boolean;
    prettier?: boolean;
  }

  interface Answers {
    name: string;
    version: string;
    description: string;
    author: string;
    license: string;
    repository: string;
    keywords: string[];
    main: string;
  }

  interface PreviousConfig {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    prettier?: Record<string, unknown>;
  }

  interface TestOptions {
    filter?: string;
    verbose?: boolean;
    bail?: boolean;
    color?: boolean;
    reporter?: string;
    jobs?: number | string;
  }

  interface WorkerResult {
    relative: string;
    output: string[];
    failure: string | null;
    passed: number;
    failed: number;
    skipped: number;
    failures: Array<{ name: string; error: string; file: string }>;
    skips: Array<{ name: string; reason: string; file: string }>;
  }

  interface InstallOptions {
    dev?: boolean;
    concurrency?: number;
    global?: boolean;
    frozen?: boolean;
    verifySignatures?: boolean;
    ignoreEngines?: boolean;
  }
  interface Target {
    global: boolean;
    root: string;
    binDir: string;
  }

  interface Plan {
    createEntry: boolean;
    updateIgnore: string[];
  }

  interface InfoOptions {
    json?: boolean;
    verbose?: boolean;
  }
  interface UninstallOptions {
    global?: boolean;
  }

  type EvalResult = { ok: true; value: unknown } | { ok: false; error: string };
}

export {};
