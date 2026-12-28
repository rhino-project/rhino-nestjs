import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { installSkill, SKILL_URL } from './skill-installer';

describe('installSkill', () => {
  let project: string;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'rhino-skill-'));
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  // `served` overrides what the site returns, to simulate a damaged download.
  function fakeSkill(
    files: Record<string, string>,
    served: Record<string, string> = {},
  ) {
    const manifest = {
      name: 'rhino',
      files: Object.entries(files).map(([name, body]) => ({
        path: name,
        sha256: createHash('sha256').update(body).digest('hex'),
      })),
    };
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
      const name = String(url).slice(SKILL_URL.length + 1);
      if (name === 'manifest.json')
        return new Response(JSON.stringify(manifest));
      return new Response(served[name] ?? files[name]);
    });
  }

  const read = (...parts: string[]) =>
    fs.readFileSync(path.join(project, ...parts), 'utf8');

  it('writes every file for each tool', async () => {
    fakeSkill({ 'SKILL.md': '# Rhino', 'references/server.md': 'rules' });

    const written = await installSkill(project, ['claude', 'agents']);

    expect(written).toEqual(['.claude/skills/rhino', '.agents/skills/rhino']);
    for (const directory of written) {
      expect(read(directory, 'SKILL.md')).toBe('# Rhino');
      expect(read(directory, 'references/server.md')).toBe('rules');
    }
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('replaces an older copy', async () => {
    const directory = path.join(project, '.claude/skills/rhino');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'SKILL.md'), 'old');
    fakeSkill({ 'SKILL.md': 'new' });

    await installSkill(project, ['claude']);

    expect(read('.claude/skills/rhino/SKILL.md')).toBe('new');
  });

  it('writes nothing when a file is damaged', async () => {
    fakeSkill(
      { 'SKILL.md': '# Rhino', 'references/server.md': 'rules' },
      { 'references/server.md': 'rul' },
    );

    await expect(installSkill(project, ['claude'])).rejects.toThrow(
      'did not download correctly',
    );
    expect(fs.readdirSync(project)).toEqual([]);
  });

  it('writes nothing when the site is not available', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('', { status: 503 }));

    await expect(installSkill(project, ['claude'])).rejects.toThrow('503');
    expect(fs.readdirSync(project)).toEqual([]);
  });

  it.each([
    '../evil.md',
    'references/../../evil.md',
    '/etc/evil',
    '.env',
    'a\\..\\evil',
    '',
    'ok.md\n',
  ])('refuses the path %j', async (name) => {
    fakeSkill({ [name]: 'x' });

    await expect(installSkill(project, ['claude'])).rejects.toThrow(
      'Unexpected file name',
    );
    expect(fs.readdirSync(project)).toEqual([]);
  });

  it('refuses an empty file list', async () => {
    fakeSkill({});

    await expect(installSkill(project, ['claude'])).rejects.toThrow(
      'not valid',
    );
  });
});
