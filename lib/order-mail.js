// Correos de un pago aprobado: confirmación al comprador y aviso a la curaduría, una sola vez cada uno.
import { COLLECTIONS } from './catalog.js';
import { mailEnabled, sendMail, orderPaidEmail, newOrderEmail } from './mailer.js';

export async function mailPaidOrder(db, order, base) {
  const sent = { customer: false, staff: 0 };
  if (order?.status !== 'approved' || order.demo || !mailEnabled()) return sent;
  const orders = db.collection(COLLECTIONS.orders);
  const claim = (field) => orders.findOneAndUpdate({ _id: order._id, [field]: { $exists: false } }, { $set: { [field]: new Date() } });

  try {
    if (await claim('mailedAt')) {
      await sendMail({ to: order.customer.email, ...orderPaidEmail({ order, url: `${base}/cuenta#pedidos` }) });
      sent.customer = true;
    }
  } catch (err) {
    console.error('[pedidos] correo de confirmación:', err.message);
  }

  try {
    if (await claim('staffMailedAt')) {
      const staff = await db.collection(COLLECTIONS.users)
        .find({ role: 'admin', passwordHash: { $exists: true } }, { projection: { email: 1 } })
        .toArray();
      if (staff.length) {
        await sendMail({ to: staff.map((u) => u.email).join(', '), ...newOrderEmail({ order, url: `${base}/admin#pedidos` }) });
        sent.staff = staff.length;
      }
    }
  } catch (err) {
    console.error('[pedidos] aviso a la curaduría:', err.message);
  }
  return sent;
}
