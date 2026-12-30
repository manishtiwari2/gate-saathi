import { z } from "zod";
import { db } from "@/lib/db";
import { ok, fail } from "@/lib/api";
import { getCurrentUser } from "@/lib/session";
import { rateLimit } from "@/lib/rate-limit";
import { isPaymentsEnabled, verifyPaymentSignature, markPaymentPaid } from "@/lib/payments";

const schema = z.object({
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
});

/**
 * Confirm a Checkout payment: only a valid Razorpay signature for one of the
 * caller's own orders grants Premium. No "already premium" guard, so a retry
 * succeeds and a second real payment is still recorded.
 */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return fail(401, "UNAUTHORIZED", "Sign in to confirm your payment");

  if (!isPaymentsEnabled()) {
    return fail(503, "COMING_SOON", "Payments are coming soon");
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(400, "BAD_REQUEST", "Invalid payment details");

  const limited = await rateLimit("billing-verify", user.id, 20, 60 * 60_000);
  if (limited) return limited;

  const payment = await db.payment.findUnique({ where: { orderId: parsed.data.razorpay_order_id } });
  if (!payment || payment.userId !== user.id) return fail(404, "NOT_FOUND", "Order not found");

  const { razorpay_payment_id: paymentId, razorpay_signature: signature } = parsed.data;
  if (!verifyPaymentSignature(payment.orderId, paymentId, signature)) {
    return fail(400, "INVALID_SIGNATURE", "Could not verify this payment");
  }

  await markPaymentPaid(payment.orderId, user.id, paymentId);
  return ok({ premium: true });
}
