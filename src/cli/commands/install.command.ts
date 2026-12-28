/**
 * rhino install
 *
 * Interactive setup wizard.  Prompts the user to:
 *   (a) configure a model-registration stub file
 *   (b) enable multi-tenant mode
 *   (c) set the org identifier column
 *   (d) scaffold an audit-trail Prisma model
 *   (e) download the Rhino AI skill into the project
 *
 * Writes a stub config to src/rhino.setup.ts.
 * Appends an AuditLog Prisma model snippet to prisma/schema.prisma.
 */
import * as path from 'path';
import * as fs from 'fs';
import {
  createInterface,
  ask,
  confirm,
  selectFromList,
  type ReadlineInterface,
} from '../utils/prompt';
import { writeFileSafely, appendIfMissing, fileExists } from '../utils/io';
import { installSkill, type SkillTool } from '../utils/skill-installer';

const AUDIT_LOG_SNIPPET = `
model AuditLog {
  id         Int      @id @default(autoincrement())
  userId     Int?
  action     String   // create | update | delete
  modelName  String
  modelId    String
  oldValues  Json?
  newValues  Json?
  ipAddress  String?
  createdAt  DateTime @default(now())
}
`;

const GETTING_STARTED_URL = 'https://rhino-project.org/nestjs/getting-started';

const SKILL_CHOICES: Record<string, SkillTool[]> = {
  'Claude Code (.claude/skills/rhino)': ['claude'],
  'Cursor, Codex and others (.agents/skills/rhino)': ['agents'],
  Both: ['claude', 'agents'],
};

export interface InstallDeps {
  rl?: ReadlineInterface;
  cwd?: string;
  /** Override the skill download (for tests). */
  installSkill?: typeof installSkill;
}

export async function runInstall(deps: InstallDeps = {}): Promise<void> {
  const cwd = deps.cwd ?? process.cwd();
  const rl = deps.rl ?? createInterface();

  console.log('\n  Rhino :: Install :: Let\'s build something great\n');

  // ---------------------------------------------------------------
  // (a) Model registration stub
  // ---------------------------------------------------------------
  const wantStub = await confirm(
    rl,
    'Create a model-registration stub file (src/rhino.setup.ts)?',
    true,
  );

  if (wantStub) {
    const stubPath = path.join(cwd, 'src', 'rhino.setup.ts');
    if (fileExists(stubPath)) {
      console.log(`  Skipped: ${stubPath} already exists.`);
    } else {
      const stubContent = generateSetupStub(false, 'id');
      writeFileSafely(stubPath, stubContent);
      console.log(`  Created: ${stubPath}`);
    }
  }

  // ---------------------------------------------------------------
  // (b) Multi-tenant
  // ---------------------------------------------------------------
  const wantMultiTenant = await confirm(
    rl,
    'Enable multi-tenant support (Organizations, Roles)?',
    false,
  );

  let orgIdentifierColumn = 'id';

  if (wantMultiTenant) {
    const col = await ask(
      rl,
      '  Which column identifies organizations? (id / slug / uuid) [id]: ',
    );
    orgIdentifierColumn = col || 'id';

    // Re-write the setup stub if it was already written
    const stubPath = path.join(cwd, 'src', 'rhino.setup.ts');
    if (fileExists(stubPath)) {
      const newContent = generateSetupStub(true, orgIdentifierColumn);
      writeFileSafely(stubPath, newContent);
      console.log(`  Updated: ${stubPath} (multi-tenant enabled)`);
    }
  }

  // ---------------------------------------------------------------
  // (d) Audit trail
  // ---------------------------------------------------------------
  const wantAudit = await confirm(
    rl,
    'Scaffold an AuditLog model in prisma/schema.prisma?',
    false,
  );

  if (wantAudit) {
    const schemaPath = path.join(cwd, 'prisma', 'schema.prisma');
    if (fileExists(schemaPath)) {
      const existing = fs.readFileSync(schemaPath, 'utf8');
      if (existing.includes('AuditLog')) {
        console.log('  Skipped: AuditLog already present in prisma/schema.prisma.');
      } else {
        fs.appendFileSync(schemaPath, `\n${AUDIT_LOG_SNIPPET}`, 'utf8');
        console.log(`  Appended AuditLog model to: ${schemaPath}`);
      }
    } else {
      console.log(
        '  Could not find prisma/schema.prisma — please add the following snippet manually:',
      );
      console.log(AUDIT_LOG_SNIPPET);
    }
  }

  // ---------------------------------------------------------------
  // (e) AI skill
  // ---------------------------------------------------------------
  const wantSkill = await confirm(
    rl,
    'Install the Rhino AI skill in this project?',
    true,
  );

  if (wantSkill) {
    const choice = await selectFromList(
      rl,
      'Which AI tools do you use?',
      Object.keys(SKILL_CHOICES),
    );

    try {
      const directories = await (deps.installSkill ?? installSkill)(
        cwd,
        SKILL_CHOICES[choice],
      );
      console.log(`  Rhino skill installed in ${directories.join(' and ')}`);
      console.log(
        '  Open your AI assistant here and type /rhino (in Codex, $rhino)',
      );
    } catch (error) {
      console.log(
        `  Could not download the Rhino skill: ${(error as Error).message}`,
      );
      console.log(
        '  Everything else is installed. Get the skill at https://rhino-project.org',
      );
    }
  }

  rl.close();

  console.log('\n  Rhino installed successfully!\n');
  console.log('  Next steps:');
  console.log('    1. Review src/rhino.setup.ts');
  console.log(`    2. Wire AppModule and main.ts: ${GETTING_STARTED_URL}`);
  console.log('    3. Add your blueprints to .rhino/blueprints/');
  console.log('    4. Run: npx rhino blueprint\n');
}

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------

function generateSetupStub(
  multiTenant: boolean,
  orgIdentifierColumn: string,
): string {
  return `/**
 * Rhino setup — generated by \`npx rhino install\`
 * Adjust this file to match your application's model configuration.
 */
import { RhinoModule } from '@rhino-dev/rhino-nestjs';
// import { PrismaService } from './prisma/prisma.service';

export const rhinoConfig = {
  models: {
    // Register your models here, e.g.:
    // users: { model: 'User', policy: UserPolicy },
  },
  routeGroups: {
    // Sign-in routes. Without \`skipAuth\`, POST /api/auth/login answers 401.
    auth: {
      prefix: 'auth',
      models: [],
      skipAuth: true,
    },
${generateModelRouteGroup(multiTenant)}  },
  multiTenant: {
    enabled: ${multiTenant},
    organizationIdentifierColumn: '${orgIdentifierColumn}',
  },
  auth: {
    jwtSecret: process.env.JWT_SECRET,
    jwtExpiresIn: '7d',
    userModel: 'user',
    emailField: 'email',
    passwordField: 'password',
  },
};

// Add to your AppModule imports:
// RhinoModule.forRoot(rhinoConfig)
//
// AppModule and main.ts need a little more wiring (guard, routing${
    multiTenant ? ', organization URLs' : ''
  }):
// ${GETTING_STARTED_URL}
`;
}

function generateModelRouteGroup(multiTenant: boolean): string {
  if (multiTenant) {
    return `    // /api/:organization/{model}
    tenant: {
      prefix: ':organization',
      models: '*' as const,
    },
`;
  }
  return `    default: {
      prefix: '',
      models: '*' as const,
    },
`;
}
