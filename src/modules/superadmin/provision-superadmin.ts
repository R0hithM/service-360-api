import 'reflect-metadata';
import { dbConfig, initializeDatabase } from '../../config/db';
import { SuperAdmin } from '../../models/entities/super-admin';
import { hashPassword } from '../../utils/password';
import { unixSeconds } from '../../utils/unix-time';

/**
 * Administrative provisioning CLI for the initial Super Admin account.
 * Reads credentials strictly from environment variables:
 *   SUPERADMIN_EMAIL, SUPERADMIN_USERNAME, SUPERADMIN_PASSWORD, SUPERADMIN_NAME (optional)
 */
async function provision(): Promise<void> {
  const email = (process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
  const username = (process.env.SUPERADMIN_USERNAME || '').trim().toLowerCase();
  const password = process.env.SUPERADMIN_PASSWORD || '';
  const fullName = (process.env.SUPERADMIN_NAME || 'Platform Super Admin').trim();

  if (!email || !username || password.length < 10) {
    console.error(
      'Usage: Set SUPERADMIN_EMAIL, SUPERADMIN_USERNAME, and SUPERADMIN_PASSWORD (min 10 chars).',
    );
    process.exit(1);
  }

  await initializeDatabase();
  const repo = dbConfig.getRepository(SuperAdmin);
  const existing = await repo.findOne({
    where: [{ email }, { username }],
  });

  const now = unixSeconds();
  const passwordHash = await hashPassword(password);

  if (existing) {
    existing.email = email;
    existing.username = username;
    existing.fullName = fullName;
    existing.passwordHash = passwordHash;
    existing.status = 'active';
    existing.updatedAt = now;
    await repo.save(existing);
    console.log(`Updated Super Admin: ${existing.username} (${existing.email})`);
  } else {
    const created = repo.create({
      email,
      username,
      fullName,
      passwordHash,
      status: 'active',
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    });
    await repo.save(created);
    console.log(`Provisioned Super Admin: ${created.username} (${created.email})`);
  }

  await dbConfig.destroy();
}

provision().catch((err) => {
  console.error('Super Admin provisioning failed:', err);
  process.exit(1);
});
