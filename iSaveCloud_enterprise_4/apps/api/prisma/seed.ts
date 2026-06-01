import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
const prisma = new PrismaClient();
async function main() {
  const passwordHash = await bcrypt.hash('Password123!', 12);
  await prisma.user.upsert({ where:{ email:'admin@isavecloud.local' }, update:{}, create:{ email:'admin@isavecloud.local', name:'Admin', passwordHash, role:'ADMIN', emailVerified:true, subscription:{ create:{ plan:'ENTERPRISE', storageLimitBytes: BigInt(1099511627776) } } } });
}
main().finally(()=>prisma.$disconnect());
