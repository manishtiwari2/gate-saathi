/**
 * Billing API. Checkout: auth, key gating, the already-premium guard and the
 * rule that the server (not the browser) decides the amount. Verify: only a
 * real signature on the caller's own order grants Premium. The Razorpay client
 * and the database are mocked, so no network or DB is needed.
 */
import { createHmac } from "node:crypto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { CurrentUser } from "@/lib/session";

const db = vi.hoisted(() => ({
  payment: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  user: { update: vi.fn() },
  $transaction: vi.fn(),
}));
const session = vi.hoisted(() => ({ user: null as CurrentUser | null }));
const rzp = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => session.user }));
vi.mock("razorpay", () => ({
  default: class {
    orders = { create: rzp.create };
  },
}));

import { POST as checkout } from "@/app/api/billing/checkout/route";
import { POST as verify } from "@/app/api/billing/verify/route";
import { resetRateLimits } from "@/lib/rate-limit";

function user(over: Partial<CurrentUser> = {}): CurrentUser {
  return {
    id: "user_abcdefghijklmnop",
    email: "u@test.local",
    displayName: "Test",
    username: null,
    avatarUrl: null,
    dailyGoalMin: 120,
    timezone: "Asia/Kolkata",
    plan: "free",
    isPremium: false,
    ...over,
  };
}

beforeEach(() => {
  vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_key");
  vi.stubEnv("RAZORPAY_KEY_SECRET", "secret");
  session.user = user();
  rzp.create.mockResolvedValue({ id: "order_123" });
  db.payment.create.mockResolvedValue({});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  resetRateLimits();
});

describe("POST /api/billing/checkout", () => {
  it("401 when signed out", async () => {
    session.user = null;
    expect((await checkout()).status).toBe(401);
    expect(rzp.create).not.toHaveBeenCalled();
  });

  it("503 when Razorpay keys are not set", async () => {
    vi.stubEnv("RAZORPAY_KEY_ID", "");
    const res = await checkout();
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("COMING_SOON");
    expect(rzp.create).not.toHaveBeenCalled();
  });

  it("409 for a user who is already premium", async () => {
    session.user = user({ plan: "premium", isPremium: true });
    expect((await checkout()).status).toBe(409);
    expect(rzp.create).not.toHaveBeenCalled();
  });

  it("creates an order at the server price and saves a created Payment", async () => {
    const res = await checkout();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      orderId: "order_123",
      amount: 4900,
      currency: "INR",
      keyId: "rzp_test_key",
    });
    const arg = rzp.create.mock.calls[0][0];
    expect(arg.amount).toBe(4900);
    expect(arg.currency).toBe("INR");
    expect(arg.receipt.length).toBeLessThanOrEqual(40);
    expect(db.payment.create).toHaveBeenCalledWith({
      data: {
        userId: "user_abcdefghijklmnop",
        orderId: "order_123",
        amountPaise: 4900,
        currency: "INR",
        status: "created",
      },
    });
  });

  it("never returns the key secret", async () => {
    const text = JSON.stringify(await (await checkout()).json());
    expect(text).not.toContain("secret");
  });

  it("502 and no Payment row when Razorpay fails", async () => {
    rzp.create.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await checkout()).status).toBe(502);
    expect(db.payment.create).not.toHaveBeenCalled();
  });

  it("429 after 10 attempts in an hour", async () => {
    for (let i = 0; i < 10; i++) expect((await checkout()).status).toBe(200);
    expect((await checkout()).status).toBe(429);
  });
});

describe("POST /api/billing/verify", () => {
  const sign = (orderId: string, paymentId: string, secret = "secret") =>
    createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");

  const body = (over: Record<string, string> = {}) => ({
    razorpay_order_id: "order_123",
    razorpay_payment_id: "pay_123",
    razorpay_signature: sign("order_123", "pay_123"),
    ...over,
  });

  const send = (data: unknown) =>
    verify(new Request("http://test/api/billing/verify", { method: "POST", body: JSON.stringify(data) }));

  const expectNothingWritten = () => {
    expect(db.payment.updateMany).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    db.payment.findUnique.mockResolvedValue({ orderId: "order_123", userId: "user_abcdefghijklmnop" });
  });

  it("401 when signed out", async () => {
    session.user = null;
    expect((await send(body())).status).toBe(401);
    expectNothingWritten();
  });

  it("503 when Razorpay keys are not set", async () => {
    vi.stubEnv("RAZORPAY_KEY_SECRET", "");
    expect((await send(body())).status).toBe(503);
    expectNothingWritten();
  });

  it("400 for a body with missing fields", async () => {
    expect((await send({ razorpay_order_id: "order_123" })).status).toBe(400);
    expectNothingWritten();
  });

  it("404 for an unknown order", async () => {
    db.payment.findUnique.mockResolvedValue(null);
    expect((await send(body())).status).toBe(404);
    expectNothingWritten();
  });

  it("404 for another user's order, even with a valid signature", async () => {
    db.payment.findUnique.mockResolvedValue({ orderId: "order_123", userId: "someone_else" });
    expect((await send(body())).status).toBe(404);
    expectNothingWritten();
  });

  it("400 and nothing written for a forged signature", async () => {
    const res = await send(body({ razorpay_signature: sign("order_123", "pay_123", "wrong") }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_SIGNATURE");
    expectNothingWritten();
  });

  it("marks the payment paid and grants Premium", async () => {
    const res = await send(body());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ premium: true });
    expect(db.payment.updateMany).toHaveBeenCalledWith({
      where: { orderId: "order_123", status: { not: "paid" } },
      data: { status: "paid", paymentId: "pay_123", paidAt: expect.any(Date) },
    });
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: "user_abcdefghijklmnop" },
      data: { plan: "premium" },
    });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it("succeeds again for a user who is already premium", async () => {
    session.user = user({ plan: "premium", isPremium: true });
    expect((await send(body())).status).toBe(200);
  });
});
