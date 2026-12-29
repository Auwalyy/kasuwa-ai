import type { Logger } from 'pino';
import mongoose from 'mongoose';

/**
 * Brings documents of earlier versions up to date. Each step looks only for documents without the
 * new fields, so repeating it does nothing. It runs before a new version starts to work.
 *
 * It uses the driver directly, because it is for all businesses at once.
 */
export async function upgradeData(logger: Logger): Promise<void> {
  const { db } = mongoose.connection;
  if (!db) throw new Error('Not connected');
  const old = { paidAmount: { $exists: false } };

  // Orders used to be paid and refunded only as a whole.
  const orders = await db.collection('orders').updateMany(old, [
    {
      $set: {
        paidAmount: { $cond: [{ $in: ['$paymentStatus', ['paid', 'refunded']] }, '$total', 0] },
        refundedAmount: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, '$total', 0] },
        source: 'team',
        items: {
          $map: { input: '$items', in: { $mergeObjects: ['$$this', { returnedQuantity: 0 }] } },
        },
      },
    },
  ]);

  const payments = db.collection('payments');
  // This index allowed one payment per order. It has to go before a refund can be added.
  const indexes = await payments.indexes().catch(() => []);
  const single = indexes.find((i) => i.name === 'businessId_1_orderId_1' && i.unique);
  if (single?.name) await payments.dropIndex(single.name);

  // A refund used to be a status of the payment. Now it is an entry of its own.
  for await (const payment of payments.find({ kind: { $exists: false } })) {
    const { _id, status, updatedAt, ...rest } = payment;
    // How the money came in says nothing about how it went back.
    delete rest.reference;
    delete rest.provider;
    delete rest.method;
    if (status === 'refunded') {
      await payments.updateOne(
        { refundOf: _id },
        {
          $setOnInsert: {
            ...rest,
            kind: 'refund',
            source: 'manual',
            createdAt: updatedAt,
            updatedAt,
          },
        },
        { upsert: true },
      );
    }
    await payments.updateOne({ _id }, { $set: { kind: 'payment' }, $unset: { status: '' } });
  }
  await db.collection('paymentattempts').updateMany({ creditedAmount: { $exists: false } }, [
    {
      $set: {
        creditedAmount: {
          $cond: [
            { $and: [{ $eq: ['$status', 'paid'] }, { $in: ['$problem', [null, 'reversed']] }] },
            '$amount',
            0,
          ],
        },
      },
    },
  ]);
  await db
    .collection('customers')
    .updateMany({ optedOut: { $exists: false } }, { $set: { optedOut: false } });
  if (orders.modifiedCount > 0) {
    logger.info({ orders: orders.modifiedCount }, 'Orders were brought up to date');
  }
}
