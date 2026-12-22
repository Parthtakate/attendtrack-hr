const { PrismaClient } = require("@prisma/client");
const { ulid } = require("ulid");

const prisma = new PrismaClient();

async function main() {
  await prisma.$transaction(async (tx) => {
    const admin = await tx.user.findFirst({
      where: {
        employeeCode: "ADM-DEV-001",
        role: "ADMIN",
        isActive: true
      }
    });

    if (!admin) throw new Error("Active Admin not found.");

    if (!admin.deviceId) {
      console.log("Admin is already unbound. No changes needed.");
      return;
    }

    await tx.user.update({
      where: { id: admin.id },
      data: { deviceId: null }
    });

    const revoked = await tx.refreshToken.updateMany({
      where: { userId: admin.id, revokedAt: null },
      data: { revokedAt: new Date() }
    });

    await tx.auditLog.create({
      data: {
        id: ulid(),
        userId: admin.id,
        role: "ADMIN",
        action: "DEVICE_BINDING_RESET",
        module: "AUTH",
        targetId: admin.id,
        meta: {
          reason: "Controlled Admin device recovery",
          previousDeviceBinding: "Cleared",
          revokedRefreshTokens: revoked.count
        }
      }
    });

    console.log("Admin device binding reset successfully.");
    console.log("Revoked refresh tokens:", revoked.count);
  });
}

main()
  .catch((error) => {
    console.error("Recovery failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
