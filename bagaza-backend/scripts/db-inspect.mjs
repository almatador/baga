import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
const rows = await prisma.$queryRawUnsafe(
  "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME"
);
const names = rows.map(r => String(r.TABLE_NAME));
console.log('TOTAL TABLES:', names.length);
const expected = ['auth_users','auth_roles','auth_sessions','product_variants','order_items','order_status_history','supplier_confirmations','stock_movements','delivery_agents','deliveries','cash_settlements','ledger_entries','whatsapp_sessions','whatsapp_events'];
console.log('MISSING:', expected.filter(t => !names.includes(t)));
const cols = await prisma.$queryRawUnsafe("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='orders' ORDER BY ORDINAL_POSITION");
console.log('orders columns:', cols.map(c => String(c.COLUMN_NAME)).join(', '));
await prisma.$disconnect();