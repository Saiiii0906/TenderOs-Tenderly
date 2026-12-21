import 'dotenv/config';
import { PrismaClient, RoleType } from '@prisma/client';
import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { encryptAesGcm } from '../src/common/utilities/crypto.util';

const prisma = new PrismaClient();

// Fixed deterministic TOTP secrets for dev/test personas when MFA is opted in
// Never reuse these outside local development or isolated test runs.
const DEV_MFA_BASE32_SECRET = 'JBSWY3DPEHPK3PXP';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run development seed in production environment.');
  }
  if (process.env.ALLOW_DEV_SEED === 'false') {
    console.log('ALLOW_DEV_SEED=false; skipping seed.');
    return;
  }

  const seedPassword = process.env.DEV_SEED_PASSWORD ?? 'TenderlyDev!2026';
  const mfaKey = process.env.MFA_ENCRYPTION_KEY ?? 'dev-only-32-byte-aes-key-tenderly!';
  const passwordHash = await argon2.hash(seedPassword, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });

  // 1. Seed Organizations (Buyer x2, Vendor x2, Pending Vendor x1)
  const platformOps = await prisma.organization.upsert({
    where: {
      registrationNumber_orgType: { registrationNumber: 'TENDERLY-PLATFORM-OPS', orgType: 'BUYER' },
    },
    update: {},
    create: {
      id: '11111111-1111-4111-8111-111111111101',
      name: 'Tenderly Platform Operations',
      orgType: 'BUYER',
      status: 'ACTIVE',
      registrationNumber: 'TENDERLY-PLATFORM-OPS',
      countryCode: 'US',
      awardApprovalMode: 'SINGLE_OFFICER',
      amendmentExtensionHours: 72,
      verifiedAt: new Date(),
    },
  });

  const northstar = await prisma.organization.upsert({
    where: {
      registrationNumber_orgType: { registrationNumber: 'US-GOV-8841209', orgType: 'BUYER' },
    },
    update: {},
    create: {
      id: '11111111-1111-4111-8111-111111111102',
      name: 'Northstar Public Transit Authority',
      orgType: 'BUYER',
      status: 'ACTIVE',
      registrationNumber: 'US-GOV-8841209',
      countryCode: 'US',
      awardApprovalMode: 'DUAL_APPROVAL',
      amendmentExtensionHours: 72,
      verifiedAt: new Date(),
    },
  });

  const metroWater = await prisma.organization.upsert({
    where: {
      registrationNumber_orgType: { registrationNumber: 'US-MUN-3109452', orgType: 'BUYER' },
    },
    update: {},
    create: {
      id: '11111111-1111-4111-8111-111111111103',
      name: 'Metro Water & Power Utility',
      orgType: 'BUYER',
      status: 'ACTIVE',
      registrationNumber: 'US-MUN-3109452',
      countryCode: 'US',
      awardApprovalMode: 'SINGLE_OFFICER',
      amendmentExtensionHours: 72,
      verifiedAt: new Date(),
    },
  });

  const apexVendor = await prisma.organization.upsert({
    where: {
      registrationNumber_orgType: { registrationNumber: 'EIN-47-9920184', orgType: 'VENDOR' },
    },
    update: {},
    create: {
      id: '11111111-1111-4111-8111-111111111104',
      name: 'Apex CleanGrid Systems',
      orgType: 'VENDOR',
      status: 'ACTIVE',
      registrationNumber: 'EIN-47-9920184',
      countryCode: 'US',
      awardApprovalMode: 'SINGLE_OFFICER',
      amendmentExtensionHours: 72,
      verifiedAt: new Date(),
    },
  });

  const vertexVendor = await prisma.organization.upsert({
    where: {
      registrationNumber_orgType: { registrationNumber: 'EIN-92-5510398', orgType: 'VENDOR' },
    },
    update: {},
    create: {
      id: '11111111-1111-4111-8111-111111111105',
      name: 'Vertex GridTech',
      orgType: 'VENDOR',
      status: 'ACTIVE',
      registrationNumber: 'EIN-92-5510398',
      countryCode: 'US',
      awardApprovalMode: 'SINGLE_OFFICER',
      amendmentExtensionHours: 72,
      verifiedAt: new Date(),
    },
  });

  await prisma.organization.upsert({
    where: {
      registrationNumber_orgType: { registrationNumber: 'EIN-88-4412093', orgType: 'VENDOR' },
    },
    update: {},
    create: {
      id: '11111111-1111-4111-8111-111111111106',
      name: 'Helios Civil Works Ltd.',
      orgType: 'VENDOR',
      status: 'PENDING_VERIFICATION',
      registrationNumber: 'EIN-88-4412093',
      countryCode: 'US',
      awardApprovalMode: 'SINGLE_OFFICER',
      amendmentExtensionHours: 72,
    },
  });

  // 2. Seed Users (Platform Admin, Buyer Org Admin, Procurement Officer, Evaluator, Vendors)
  const usersSpec = [
    {
      id: '22222222-2222-4222-8222-222222222201',
      email: 'platform.admin@tenderly.dev',
      fullName: 'Jordan Hayes',
      mfaEnabled: false,
    },
    {
      id: '22222222-2222-4222-8222-222222222202',
      email: 'org.admin@northstar.dev',
      fullName: 'Clara Sterling',
      mfaEnabled: false,
    },
    {
      id: '22222222-2222-4222-8222-222222222203',
      email: 'officer@northstar.dev',
      fullName: 'Elena Vance',
      mfaEnabled: false,
    },
    {
      id: '22222222-2222-4222-8222-222222222204',
      email: 'evaluator@northstar.dev',
      fullName: 'Dr. Marcus Chen',
      mfaEnabled: false,
    },
    {
      id: '22222222-2222-4222-8222-222222222205',
      email: 'vendor@apexcleangrid.dev',
      fullName: 'Priya Nair',
      mfaEnabled: false,
    },
    {
      id: '22222222-2222-4222-8222-222222222206',
      email: 'vendor@vertexgrid.dev',
      fullName: 'David Morales',
      mfaEnabled: false,
    },
  ];

  const userByFixtureId = new Map<string, string>();
  for (const u of usersSpec) {
    const upsertedUser = await prisma.user.upsert({
      where: { email: u.email },
      update: {
        fullName: u.fullName,
        passwordHash,
        status: 'ACTIVE',
        mfaEnabled: u.mfaEnabled,
        mfaSecretEnc: u.mfaEnabled ? encryptAesGcm(DEV_MFA_BASE32_SECRET, mfaKey) : null,
      },
      create: {
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        passwordHash,
        status: 'ACTIVE',
        mfaEnabled: u.mfaEnabled,
        mfaSecretEnc: u.mfaEnabled ? encryptAesGcm(DEV_MFA_BASE32_SECRET, mfaKey) : null,
      },
    });
    userByFixtureId.set(u.id, upsertedUser.id);
  }
  const resolveUserId = (fixtureId: string) => userByFixtureId.get(fixtureId) ?? fixtureId;

  // 3. Memberships + Active Role Assignments
  const membershipSpecs: Array<{
    id: string;
    userId: string;
    orgId: string;
    role: RoleType;
  }> = [
    {
      id: '33333333-3333-4333-8333-333333333301',
      userId: resolveUserId('22222222-2222-4222-8222-222222222201'),
      orgId: platformOps.id,
      role: 'PLATFORM_ADMIN',
    },
    {
      id: '33333333-3333-4333-8333-333333333302',
      userId: resolveUserId('22222222-2222-4222-8222-222222222202'),
      orgId: northstar.id,
      role: 'ORG_ADMIN',
    },
    {
      id: '33333333-3333-4333-8333-333333333303',
      userId: resolveUserId('22222222-2222-4222-8222-222222222203'),
      orgId: northstar.id,
      role: 'PROCUREMENT_OFFICER',
    },
    // Dual-org membership on Elena Vance for real org-switching & cache isolation tests
    {
      id: '33333333-3333-4333-8333-333333333304',
      userId: resolveUserId('22222222-2222-4222-8222-222222222203'),
      orgId: metroWater.id,
      role: 'ORG_ADMIN',
    },
    {
      id: '33333333-3333-4333-8333-333333333305',
      userId: resolveUserId('22222222-2222-4222-8222-222222222204'),
      orgId: northstar.id,
      role: 'EVALUATOR',
    },
    {
      id: '33333333-3333-4333-8333-333333333306',
      userId: resolveUserId('22222222-2222-4222-8222-222222222205'),
      orgId: apexVendor.id,
      role: 'VENDOR',
    },
    {
      id: '33333333-3333-4333-8333-333333333307',
      userId: resolveUserId('22222222-2222-4222-8222-222222222206'),
      orgId: vertexVendor.id,
      role: 'VENDOR',
    },
  ];

  const platformAdminId = resolveUserId('22222222-2222-4222-8222-222222222201');
  for (const m of membershipSpecs) {
    const upsertedMembership = await prisma.membership.upsert({
      where: {
        userId_organizationId: { userId: m.userId, organizationId: m.orgId },
      },
      update: { status: 'ACTIVE' },
      create: {
        id: m.id,
        userId: m.userId,
        organizationId: m.orgId,
        status: 'ACTIVE',
        acceptedAt: new Date(),
      },
    });

    const existingRole = await prisma.roleAssignment.findFirst({
      where: { membershipId: upsertedMembership.id, role: m.role, active: true },
    });
    if (!existingRole) {
      await prisma.roleAssignment.create({
        data: {
          membershipId: upsertedMembership.id,
          role: m.role,
          active: true,
          assignedByUserId: platformAdminId,
        },
      });
    }
  }

  // 4. Vendor Profiles
  await prisma.vendorProfile.upsert({
    where: { organizationId: apexVendor.id },
    update: {},
    create: {
      organizationId: apexVendor.id,
      categories: ['Clean Energy & Fleet', 'IT & Cybersecurity'],
      summary:
        'Turnkey EV transit depot charging hardware, battery microgrids, and telemetry integration.',
      annualTurnover: '42500000.00',
      currency: 'USD',
      complianceVerified: true,
    },
  });

  await prisma.vendorProfile.upsert({
    where: { organizationId: vertexVendor.id },
    update: {},
    create: {
      organizationId: vertexVendor.id,
      categories: ['Clean Energy & Fleet', 'Civil Engineering'],
      summary: 'High-voltage substation automation, switchgear, and fleet civil works contractor.',
      annualTurnover: '28000000.00',
      currency: 'USD',
      complianceVerified: true,
    },
  });

  // 5. Initial Notifications & Safe Seed Audit Events (idempotent dedupeKey / check)
  await prisma.notification.upsert({
    where: { dedupeKey: 'seed-notif-officer-welcome' },
    update: {},
    create: {
      recipientUserId: '22222222-2222-4222-8222-222222222203',
      organizationId: northstar.id,
      eventType: 'WORKSPACE_READY',
      title: 'Northstar Governance Workspace Active',
      body: 'Dual Approval award mode and 72-hour substantive amendment rule are configured.',
      linkPath: '/buyer/dashboard',
      dedupeKey: 'seed-notif-officer-welcome',
    },
  });

  await prisma.notification.upsert({
    where: { dedupeKey: 'seed-notif-vendor-welcome' },
    update: {},
    create: {
      recipientUserId: '22222222-2222-4222-8222-222222222205',
      organizationId: apexVendor.id,
      eventType: 'ORG_VERIFIED',
      title: 'Vendor Compliance Profile Verified',
      body: 'Apex CleanGrid Systems is approved to inspect public tenders and upload sealed proposals.',
      linkPath: '/vendor/profile',
      dedupeKey: 'seed-notif-vendor-welcome',
    },
  });

  const existingSeedAudit = await prisma.auditEvent.findFirst({
    where: { action: 'SEED_DATABASE_INITIALIZED' },
  });
  if (!existingSeedAudit) {
    await prisma.auditEvent.create({
      data: {
        actorUserId: '22222222-2222-4222-8222-222222222201',
        actorRole: 'PLATFORM_ADMIN',
        organizationId: null,
        action: 'SEED_DATABASE_INITIALIZED',
        resourceType: 'Security',
        resourceId: northstar.id,
        requestId: randomUUID(),
        metadataJson: {
          seededOrgs: 6,
          seededUsers: 6,
          note: 'Development-only deterministic fixtures initialized',
        },
      },
    });
  }

  console.log(
    'Seed completed cleanly: 6 organizations, 6 users, 7 memberships, 2 vendor profiles.',
  );
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
