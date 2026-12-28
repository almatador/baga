import { afterEach, describe, expect, it, vi } from 'vitest';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    whatsapp_messages: { updateMany: vi.fn() },
    whatsapp_delivery_attempts: { updateMany: vi.fn() },
    whatsapp_events: { updateMany: vi.fn() },
  },
}));

vi.mock('../src/core/database/index.js', () => ({ prisma: prismaMock }));

import { Prisma } from '@prisma/client';
import { redactExpiredWhatsAppData } from '../src/domains/whatsapp/services/retention.service.js';

describe('WhatsApp retention controls', () => {
  afterEach(() => vi.clearAllMocks());

  it('does not redact or delete anything until a policy is explicitly provided', async () => {
    await expect(redactExpiredWhatsAppData({}, new Date('2026-01-01T00:00:00.000Z'))).resolves.toEqual({
      messageContent: 0,
      deliveryMetadata: 0,
      webhookMetadata: 0,
    });
    expect(prismaMock.whatsapp_messages.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.whatsapp_events.updateMany).not.toHaveBeenCalled();
  });

  it('redacts content and delivery metadata only at their separately configured cutoffs', async () => {
    prismaMock.whatsapp_messages.updateMany.mockResolvedValue({ count: 2 });
    prismaMock.whatsapp_delivery_attempts.updateMany.mockResolvedValue({ count: 3 });
    prismaMock.whatsapp_events.updateMany.mockResolvedValue({ count: 4 });

    await expect(redactExpiredWhatsAppData({
      messageContentDays: 30,
      deliveryMetadataDays: 90,
      webhookMetadataDays: 45,
    }, new Date('2026-01-31T00:00:00.000Z'))).resolves.toEqual({
      messageContent: 2,
      deliveryMetadata: 5,
      webhookMetadata: 4,
    });

    expect(prismaMock.whatsapp_messages.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ created_at: { lt: new Date('2026-01-01T00:00:00.000Z') } }),
      data: expect.objectContaining({ message: '', metadata: Prisma.DbNull }),
    }));
    expect(prismaMock.whatsapp_delivery_attempts.updateMany).toHaveBeenCalledOnce();
    expect(prismaMock.whatsapp_events.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ created_at: { lt: new Date('2025-12-17T00:00:00.000Z') } }),
      data: expect.objectContaining({ payload: Prisma.DbNull }),
    }));
  });
});
