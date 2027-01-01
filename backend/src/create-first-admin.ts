import { Prisma, PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ulid } from 'ulid';

const MIN_PASSWORD_LENGTH = 12;

/**
 * Creates the first admin of a new system (see docs/DEPLOYMENT.md). Works once: it refuses
 * as soon as there is an admin, also a deactivated one.
 */
export async function createFirstAdmin(
  prisma: PrismaClient,
  env: Record<string, string | undefined>,
): Promise<void> {
  const name = env.FIRST_ADMIN_NAME?.trim();
  const phone = env.FIRST_ADMIN_PHONE?.trim();
  const password = env.FIRST_ADMIN_PASSWORD ?? '';
  if (!name || !phone) {
    throw new Error('Set FIRST_ADMIN_NAME, FIRST_ADMIN_PHONE and FIRST_ADMIN_PASSWORD');
  }
  if (!/^\+\d{10,15}$/.test(phone)) {
    throw new Error('FIRST_ADMIN_PHONE needs the country code, for example +919876543210');
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`FIRST_ADMIN_PASSWORD needs at least ${MIN_PASSWORD_LENGTH} characters`);
  }

  const passwordHash = await bcrypt.hash(password, 10);
  await prisma.$transaction(
    async (tx) => {
      if (await tx.user.findFirst({ where: { role: Role.ADMIN } })) {
        throw new Error('There is already an admin. Nothing was changed');
      }
      const id = ulid();
      await tx.user.create({
        data: {
          id,
          employeeCode: `ADM-${id.slice(-6)}`,
          name,
          phone,
          passwordHash,
          role: Role.ADMIN,
        },
      });
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: id,
          role: Role.ADMIN,
          action: 'FIRST_ADMIN_CREATED',
          module: 'EMPLOYEES',
          targetId: id,
        },
      });
    },
    // Two runs at the same moment cannot both find no admin.
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

if (require.main === module) {
  const prisma = new PrismaClient();
  createFirstAdmin(prisma, process.env)
    .then(() => console.log('The first admin was created. You can sign in now.'))
    .catch((error: Error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
