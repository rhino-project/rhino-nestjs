/**
 * Downloads the Rhino AI skill from the documentation site into a project.
 *
 * Everything is fetched and checked before anything is written, so a failed
 * download never leaves half a skill behind.
 */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export const SKILL_URL = 'https://rhino-project.org/skills/rhino';

/** Where each AI tool looks for project skills. */
const DESTINATIONS = {
  claude: '.claude/skills/rhino',
  agents: '.agents/skills/rhino',
} as const;

export type SkillTool = keyof typeof DESTINATIONS;

const SAFE_PATH =
  /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

/** Returns the directories written, relative to `cwd`. */
export async function installSkill(
  cwd: string,
  tools: SkillTool[],
  url: string = SKILL_URL,
): Promise<string[]> {
  const files = await download(url);

  return tools.map((tool) => {
    const directory = DESTINATIONS[tool];
    for (const [name, content] of files) {
      const target = path.join(cwd, directory, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    return directory;
  });
}

async function download(url: string): Promise<Map<string, Buffer>> {
  const manifest = JSON.parse((await get(url, 'manifest.json')).toString());
  if (!Array.isArray(manifest?.files) || manifest.files.length === 0) {
    throw new Error('The skill file list is not valid.');
  }

  const files = new Map<string, Buffer>();
  for (const entry of manifest.files) {
    const name = String(entry?.path ?? '');
    // Names come from the network: stay inside the skill directory.
    if (!SAFE_PATH.test(name)) {
      throw new Error(`Unexpected file name in the skill: ${name}`);
    }

    const content = await get(url, name);
    const hash = createHash('sha256').update(content).digest('hex');
    if (hash !== entry.sha256) {
      throw new Error(`${name} did not download correctly.`);
    }
    files.set(name, content);
  }
  return files;
}

async function get(url: string, name: string): Promise<Buffer> {
  const response = await fetch(`${url}/${name}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`${url}/${name} answered ${response.status}.`);
  }
  return Buffer.from(await response.arrayBuffer());
}
