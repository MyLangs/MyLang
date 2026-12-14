import fs from "node:fs/promises";
import path from "node:path";
import { formatExternal } from "../../../prettier/documents/external";
import { optionsFor, readOptions } from "../../../prettier/config/options";
import { DefaultProjectConfig } from "../../../prettier/config/constants";

/**
 * Write `config` to the `mylang.json` at `file`, formatted as `mylang prettier` would by
 * the settings in it: a file written by the tool should pass the tool's own check.
 */
async function writeProjectFile(file: string, config: object): Promise<void> {
  const text = JSON.stringify(config, null, 2) + "\n";

  const { prettier: section } = config as {
    prettier?: Record<string, unknown>;
  };

  await fs.writeFile(file, await formatted(text, file, section));
}

async function formatted(
  text: string,
  file: string,
  section: Record<string, unknown> = {},
): Promise<string> {
  try {
    const options = optionsFor(
      file,
      { ...DefaultProjectConfig, ...readOptions(section, file) },
      path.dirname(file),
    );

    return options.external ? await formatExternal(text, file, options) : text;
  } catch {
    // settings with a mistake in them are for `mylang prettier` to report
    return text;
  }
}

export { writeProjectFile };
