import { PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ulid } from 'ulid';

async function main(): Promise<void> {
  // The passwords below are known to everyone with the source code.
  const { hostname } = new URL(process.env.DATABASE_URL ?? 'missing:');
  if (
    process.env.NODE_ENV !== 'development' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  ) {
    throw new Error(
      'The dev seed only runs with NODE_ENV=development and a database on this computer',
    );
  }

  const prisma = new PrismaClient();
  const phone = process.env.DEV_TEST_PHONE ?? '+919876543210';
  const password = process.env.DEV_TEST_PASSWORD ?? 'Test@1234';
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await prisma.user.upsert({
    where: { phone },
    update: {
      passwordHash,
      isActive: true,
      deletedAt: null,
      deviceId: null, // allow first-login device binding
    },
    create: {
      id: ulid(),
      employeeCode: 'EMP-DEV-001',
      name: 'Dev Test Employee',
      phone,
      passwordHash,
      role: Role.EMPLOYEE,
      department: 'Field Operations',
      isActive: true,
    },
    select: {
      id: true,
      employeeCode: true,
      name: true,
      phone: true,
      role: true,
    },
  });

  console.log('Seeded development employee:', user);

  const hrPhone = process.env.DEV_HR_PHONE ?? '+919876543211';
  const hrPassword = process.env.DEV_HR_PASSWORD ?? 'HrTest@1234';
  const hrPasswordHash = await bcrypt.hash(hrPassword, 10);

  const hrUser = await prisma.user.upsert({
    where: { phone: hrPhone },
    update: {
      passwordHash: hrPasswordHash,
      isActive: true,
      deletedAt: null,
      deviceId: null,
    },
    create: {
      id: ulid(),
      employeeCode: 'HR-DEV-001',
      name: 'Dev Test HR',
      phone: hrPhone,
      passwordHash: hrPasswordHash,
      role: Role.HR,
      department: 'Human Resources',
      isActive: true,
    },
    select: {
      id: true,
      employeeCode: true,
      name: true,
      phone: true,
      role: true,
    },
  });

  console.log('Seeded development HR:', hrUser);

  const adminPhone = process.env.DEV_ADMIN_PHONE ?? '+919876543212';
  const adminPasswordHash = await bcrypt.hash(process.env.DEV_ADMIN_PASSWORD ?? 'AdminTest@1234', 10);
  const adminUser = await prisma.user.upsert({
    where: { phone: adminPhone },
    update: { passwordHash: adminPasswordHash, isActive: true, deletedAt: null, deviceId: null },
    create: {
      id: ulid(),
      employeeCode: 'ADM-DEV-001',
      name: 'Dev Test Admin',
      phone: adminPhone,
      passwordHash: adminPasswordHash,
      role: Role.ADMIN,
      department: 'Administration',
      isActive: true,
    },
    select: { id: true, employeeCode: true, name: true, phone: true, role: true },
  });
  console.log('Seeded development Admin:', adminUser);

  const supPhone = process.env.DEV_SUP_PHONE ?? '+919876543213';
  const supPasswordHash = await bcrypt.hash(process.env.DEV_SUP_PASSWORD ?? 'SupTest@1234', 10);
  const supUser = await prisma.user.upsert({
    where: { phone: supPhone },
    update: { passwordHash: supPasswordHash, isActive: true, deletedAt: null, deviceId: null },
    create: {
      id: ulid(),
      employeeCode: 'SUP-DEV-001',
      name: 'Dev Test Supervisor',
      phone: supPhone,
      passwordHash: supPasswordHash,
      role: Role.SUPERVISOR,
      department: 'Field Operations',
      isActive: true,
    },
    select: { id: true, employeeCode: true, name: true, phone: true, role: true },
  });
  console.log('Seeded development Supervisor:', supUser);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
