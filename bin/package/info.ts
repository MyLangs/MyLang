import fs from "node:fs/promises";
import path from "node:path";
import { normalizeBin } from "./bin";
import { fileExists, readConfig } from "./utils/utils";
import { cyan, green, yellow, red, dim } from "./utils/colors";

const ModulesDir = ".module";
const CacheDir = path.join(".mylang", "cache");
const LabelWidtn = 13;
const row = (label: string, value: string) =>
  `  ${cyan(label.padEnd(LabelWidtn))} ${value}`;
const missing = dim("-");

function formatAuthor(author: MyLangJSON["author"]): string | undefined {
  if (!author) return undefined;
  if (typeof author === "string") return author;

  const parts = [
    author.name,
    author.email && `<${author.email}>`,
    author.url && `(${author.url})`,
  ];

  return parts.filter(Boolean).join(" ") || undefined;
}

function formatRepo(repo: MyLangJSON["repository"]): string | undefined {
  if (!repo) return undefined;
  return typeof repo === "string" ? repo : repo.url;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;

  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let i = 0;

  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(1)} ${units[i]}`;
}

async function dirStats(dir: string): Promise<{ size: number; files: number }> {
  let entries;

  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return { size: 0, files: 0 };
  }

  let size = 0;
  let files = 0;

  for (const entry of entries) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      const sub = await dirStats(full);

      size += sub.size;
      files += sub.files;
    } else if (entry.isFile()) {
      size += (await fs.stat(full)).size;
      files++;
    }
  }
  return { size, files };
}

async function describeDep(ref: string) {
  const [ownerRepo, gitRef] = ref.split("@");
  const [owner, repo] = (ownerRepo ?? "").split(":");
  const installed =
    owner && repo
      ? await fileExists(path.join(ModulesDir, owner, repo))
      : false;

  return { owner, repo, gitRef, installed, ref };
}

async function printDeps(
  title: string,
  deps: Record<string, string> | undefined,
  verbose: boolean = false,
) {
  const entries = Object.entries(deps ?? {});

  if (!entries.length) return;

  console.log(`\n${cyan(`${title} (${entries.length})`)}`);

  const described = await Promise.all(
    entries.map(([, spec]) => describeDep(spec)),
  );

  described.forEach((dep, i) => {
    const [key, spec] = entries[i]!;
    const name = dep.owner && dep.repo ? `${dep.owner}/${dep.repo}` : dep.ref;
    const version = dep.gitRef ? dim(` @${dep.gitRef}`) : "";

    console.log(
      dep.installed
        ? `  ${green("✓")} ${name}${version}`
        : `  ${red("✗")} ${name}${version} ${yellow("(not installed, run `mylang install`)")}`,
    );

    if (verbose) {
      if (key !== name) {
        console.log(dim(`      key:  ${key}`));
      }
      if (spec !== name) {
        console.log(dim(`      spec: ${spec}`));
      }
    }
  });
}

async function showInfo(
  mylangVersion: string,
  options: InfoOptions = {},
): Promise<void> {
  const root = process.cwd();
  const config = await readConfig(root, false);

  if (!config) {
    console.log(yellow("No mylang.json found in the current directory."));
    console.log(`Run ${cyan("mylang init")} to create a project.`);
    return;
  }

  const entry = config.main ?? config.entry;
  const scripts = config.scripts ?? {};
  const bin = config.bin ?? {};
  const cache = await dirStats(path.join(root, CacheDir));
  const configPath = path.join(root, "mylang.json");
  const cacheDir = path.join(root, CacheDir);
  const entryPath = entry ? path.resolve(root, entry) : undefined;

  const knownKeys = new Set([
    "name",
    "version",
    "description",
    "author",
    "license",
    "repository",
    "homepage",
    "keywords",
    "main",
    "entry",
    "scripts",
    "bin",
    "dependencies",
    "devDependencies",
    "env",
  ]);
  const extraKeys = Object.keys(config).filter((k) => !knownKeys.has(k));

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          name: config.name,
          version: config.version,
          description: config.description,
          author: formatAuthor(config.author),
          license: config.license,
          repository: formatRepo(config.repository),
          homepage: config.homepage,
          keywords: config.keywords,
          entry,
          scripts,
          bin,
          env: config.env,
          dependencies: config.dependencies ?? {},
          devDependencies: config.devDependencies ?? {},
          environment: {
            mylang: mylangVersion,
            node: process.version,
            platform: `${process.platform} ${process.arch}`,
            cwd: root,
          },
          ...(options.verbose && {
            verbose: {
              configPath,
              entryPath,
              entryExists: entryPath ? await fileExists(entryPath) : false,
              cacheDir,
              extraConfigKeys: Object.fromEntries(
                extraKeys.map((k) => [
                  k,
                  (config as Record<string, unknown>)[k],
                ]),
              ),
              environment: {
                nodeExecPath: process.execPath,
                pid: process.pid,
                argv: process.argv,
                mylangEnv: Object.fromEntries(
                  Object.entries(process.env).filter(([k]) =>
                    k.startsWith("MYLANG_"),
                  ),
                ),
              },
            },
          }),
          cache,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(cyan("Project"));
  if (options.verbose) {
    console.log(row("Config:", configPath));
  }
  console.log(row("Name:", config.name ?? missing));
  console.log(row("Version:", config.version ?? missing));
  console.log(row("Description:", config.description ?? missing));
  console.log(row("Author:", formatAuthor(config.author) ?? missing));
  console.log(row("License:", config.license ?? missing));
  console.log(row("Repository:", formatRepo(config.repository) ?? missing));
  console.log(row("Homepage:", config.homepage ?? missing));
  console.log(
    row(
      "Keywords:",
      config.keywords?.length ? config.keywords.join(", ") : missing,
    ),
  );

  const envList =
    (await fileExists(".env")) && !config.env
      ? [".env"]
      : [config.env ?? []].flat().filter(Boolean);

  if (envList.length) {
    for (const [i, file] of envList.entries()) {
      const abs = path.resolve(root, file);
      const ok = await fileExists(abs);

      console.log(
        row(
          i === 0 ? "Env:" : "",
          `${file} ${ok ? green("✓") : red("✗ file not found")}`,
        ),
      );

      if (options.verbose) {
        console.log(row("", dim(abs)));
      }
    }
  } else {
    console.log(row("Env:", missing));
  }

  if (entry) {
    const ok = await fileExists(path.join(root, entry));

    console.log(
      row("Entry:", `${entry} ${ok ? green("✓") : red("✗ file not found")}`),
    );
    if (options.verbose && entryPath) {
      console.log(row("", dim(entryPath)));
    }
  }

  const scriptNames = typeof scripts === "string" ? [] : Object.keys(scripts);

  console.log(`\n${cyan(`Scripts (${scriptNames.length})`)}`);

  if (scriptNames.length) {
    const width = Math.max(...scriptNames.map((n) => n.length));

    for (const name of scriptNames) {
      console.log(`  ${cyan(name.padEnd(width))}  ${scripts[name]}`);
    }

    console.log(dim(`  run with: mylang run <script>`));
  } else {
    console.log(`  ${missing}`);
  }

  const binNames = await normalizeBin(
    config,
    config.name ?? path.basename(root),
  );
  const binEntries = Object.entries(binNames);

  if (binEntries.length) {
    console.log(`\n${cyan(`Bin (${binEntries.length})`)}`);

    const width = Math.max(...binEntries.map(([name]) => name.length));

    for (const [name, file] of binEntries) {
      let status = "";

      if (options.verbose) {
        const ok = await fileExists(path.resolve(root, file));
        status = ` ${ok ? green("✓") : red("✗ file not found")}`;
      }

      console.log(`  ${cyan(name.padEnd(width))}  ${file}${status}`);
    }

    console.log(dim(`  run with: mylang exec <bin-name>`));
    console.log(dim(`  install globally and run with: <bin-name> ...args`));
  }

  await printDeps("Dependencies", config.dependencies, options.verbose);
  await printDeps("Dev dependencies", config.devDependencies, options.verbose);

  console.log(`\n${cyan("Environment")}`);
  console.log(row("MyLang:", `v${mylangVersion}`));
  console.log(row("Node:", process.version));
  console.log(row("Platform:", `${process.platform} ${process.arch}`));
  console.log(row("Directory:", root));
  if (options.verbose) {
    console.log(row("Node path:", process.execPath));
    console.log(row("PID:", String(process.pid)));
    console.log(row("Cache dir:", cacheDir));

    const mylangEnv = Object.entries(process.env).filter(([k]) =>
      k.startsWith("MYLANG_"),
    );
    if (mylangEnv.length) {
      console.log(row("Env vars:", ""));
      for (const [k, v] of mylangEnv) {
        console.log(`  ${cyan(k)}=${v}`);
      }
    }
  }
  console.log(
    row(
      "Cache:",
      cache.files
        ? `${formatBytes(cache.size)} (${cache.files} files)`
        : dim("empty"),
    ),
  );

  const recommended = [
    "description",
    "author",
    "license",
    "repository",
    "keywords",
  ] as const;

  const absent = recommended.filter((key) => {
    const value = config[key];
    return (
      value === undefined ||
      value === "" ||
      (Array.isArray(value) && !value.length)
    );
  });

  if (options.verbose && extraKeys.length) {
    console.log(`\n${cyan("Other config fields")}`);
    for (const key of extraKeys) {
      const value = (config as Record<string, unknown>)[key];
      console.log(row(`${key}:`, JSON.stringify(value)));
    }
  }

  if (absent.length) {
    console.log(`\n${yellow("Tip:")} add to mylang.json: ${absent.join(", ")}`);
  }
}

export { showInfo };
