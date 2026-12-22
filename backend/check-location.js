const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

async function main() {
  const employee = await prisma.user.findUnique({
    where: { employeeCode: "EMP-DEV-001" },
    select: { id: true, name: true, employeeCode: true }
  });

  if (!employee) throw new Error("Employee not found");

  const records = await prisma.attendance.findMany({
    where: {
      employeeId: employee.id,
      date: new Date("2026-12-21T00:00:00.000Z")
    },
    include: {
      locationPings: true
    }
  });

  console.log(JSON.stringify({ employee, records }, null, 2));
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
