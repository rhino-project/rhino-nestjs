import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as ts from 'typescript';
import { runInstall } from './install.command';
import type { ReadlineInterface } from '../utils/prompt';

// -----------------------------------------------------------------------
// Fake readline that answers questions in order
// -----------------------------------------------------------------------
function mockRl(answers: string[]): ReadlineInterface {
  const queue = [...answers];
  return {
    question(_q: string, cb: (a: string) => void) {
      setImmediate(() => cb(queue.shift() ?? ''));
    },
    close: jest.fn(),
  };
}

describe('runInstall', () => {
  let tmpDir: string;
  let consoleSpy: jest.SpyInstance;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhino-install-'));
    consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    consoleSpy.mockRestore();
    jest.restoreAllMocks();
  });

  it('happy path: creates setup stub, skips multi-tenant, skips audit, skips skills', async () => {
    // Answers: create stub? yes, multi-tenant? no, audit trail? no, skills? no
    const rl = mockRl(['y', 'n', 'n', 'n']);

    await runInstall({ rl, cwd: tmpDir });

    const stubPath = path.join(tmpDir, 'src', 'rhino.setup.ts');
    expect(fs.existsSync(stubPath)).toBe(true);
    const content = fs.readFileSync(stubPath, 'utf8');
    expect(content).toContain('rhinoConfig');
    expect(content).toContain('enabled: false');
    expect(content).toContain('jwtSecret: process.env.JWT_SECRET,');
    expect(content).not.toContain('change-me');
  });

  it('skips setup stub when user answers no', async () => {
    // no to stub, no to multi-tenant, no to audit, no to skills
    const rl = mockRl(['n', 'n', 'n', 'n']);
    await runInstall({ rl, cwd: tmpDir });

    const stubPath = path.join(tmpDir, 'src', 'rhino.setup.ts');
    expect(fs.existsSync(stubPath)).toBe(false);
  });

  it('enables multi-tenant and uses provided org column', async () => {
    // yes to stub, yes to multi-tenant, column=slug, no to audit, no to skills
    const rl = mockRl(['y', 'y', 'slug', 'n', 'n']);
    await runInstall({ rl, cwd: tmpDir });

    const stubPath = path.join(tmpDir, 'src', 'rhino.setup.ts');
    const content = fs.readFileSync(stubPath, 'utf8');
    expect(content).toContain('enabled: true');
    expect(content).toContain("organizationIdentifierColumn: 'slug'");
  });

  it('generates a sign-in group and the model group for the chosen mode', async () => {
    const generate = async (answers: string[]) => {
      const cwd = fs.mkdtempSync(path.join(tmpDir, 'app-'));
      await runInstall({ rl: mockRl(answers), cwd });
      const source = fs.readFileSync(path.join(cwd, 'src', 'rhino.setup.ts'), 'utf8');
      const js = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
      }).outputText;
      const mod = { exports: {} as any };
      new Function('module', 'exports', 'require', js)(mod, mod.exports, () => ({}));
      return mod.exports.rhinoConfig;
    };

    const single = await generate(['y', 'n', 'n', 'n']);
    expect(single.routeGroups).toEqual({
      auth: { prefix: 'auth', models: [], skipAuth: true },
      default: { prefix: '', models: '*' },
    });

    const multi = await generate(['y', 'y', 'slug', 'n', 'n']);
    expect(multi.routeGroups).toEqual({
      auth: { prefix: 'auth', models: [], skipAuth: true },
      tenant: { prefix: ':organization', models: '*' },
    });
  });

  it('appends AuditLog snippet to prisma/schema.prisma', async () => {
    // Create existing schema
    const schemaDir = path.join(tmpDir, 'prisma');
    fs.mkdirSync(schemaDir, { recursive: true });
    const schemaPath = path.join(schemaDir, 'schema.prisma');
    fs.writeFileSync(schemaPath, 'model User { id Int @id }');

    // yes to stub, no to multi-tenant, yes to audit, no to skills
    const rl = mockRl(['y', 'n', 'y', 'n']);
    await runInstall({ rl, cwd: tmpDir });

    const content = fs.readFileSync(schemaPath, 'utf8');
    expect(content).toContain('AuditLog');
  });

  it('does not duplicate AuditLog if already present', async () => {
    const schemaDir = path.join(tmpDir, 'prisma');
    fs.mkdirSync(schemaDir, { recursive: true });
    const schemaPath = path.join(schemaDir, 'schema.prisma');
    const existing =
      'model User { id Int @id }\nmodel AuditLog { id Int @id }';
    fs.writeFileSync(schemaPath, existing);

    const rl = mockRl(['y', 'n', 'y', 'n']);
    await runInstall({ rl, cwd: tmpDir });

    const content = fs.readFileSync(schemaPath, 'utf8');
    const count = (content.match(/AuditLog/g) ?? []).length;
    expect(count).toBe(1);
  });

  it('installs the skill for the chosen tools', async () => {
    const installSkill = jest
      .fn()
      .mockResolvedValue(['.claude/skills/rhino', '.agents/skills/rhino']);

    // stub? no, multi-tenant? no, audit? no, skill? yes, tools: both
    const rl = mockRl(['n', 'n', 'n', 'y', '3']);
    await runInstall({ rl, cwd: tmpDir, installSkill });

    expect(installSkill).toHaveBeenCalledWith(tmpDir, ['claude', 'agents']);
    expect(consoleSpy).toHaveBeenCalledWith(
      '  Rhino skill installed in .claude/skills/rhino and .agents/skills/rhino',
    );
  });

  it('defaults to Claude Code', async () => {
    const installSkill = jest.fn().mockResolvedValue(['.claude/skills/rhino']);
    await runInstall({
      rl: mockRl(['n', 'n', 'n', '', '']),
      cwd: tmpDir,
      installSkill,
    });

    expect(installSkill).toHaveBeenCalledWith(tmpDir, ['claude']);
  });

  it('downloads nothing when the user says no', async () => {
    const installSkill = jest.fn();
    await runInstall({
      rl: mockRl(['n', 'n', 'n', 'n']),
      cwd: tmpDir,
      installSkill,
    });

    expect(installSkill).not.toHaveBeenCalled();
  });

  it('finishes the wizard when the download fails', async () => {
    const installSkill = jest.fn().mockRejectedValue(new Error('no network'));
    await runInstall({
      rl: mockRl(['n', 'n', 'n', 'y', '1']),
      cwd: tmpDir,
      installSkill,
    });

    expect(consoleSpy).toHaveBeenCalledWith(
      '  Could not download the Rhino skill: no network',
    );
    expect(consoleSpy).toHaveBeenCalledWith(
      '\n  Rhino installed successfully!\n',
    );
  });
});
