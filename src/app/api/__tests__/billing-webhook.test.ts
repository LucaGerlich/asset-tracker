import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(),
  PLANS: {
    starter: { maxAssets: 100, maxUsers: 3, priceId: "price_starter" },
    professional: { maxAssets: 5000, maxUsers: 25, priceId: "price_pro" },
    enterprise: { maxAssets: -1, maxUsers: -1, priceId: "price_ent" },
  },
}));

import { POST } from "@/app/api/billing/webhook/route";
import prisma from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { logger } from "@/lib/logger";

const mockPrisma = vi.mocked(prisma, true);
const mockGetStripe = vi.mocked(getStripe);
const constructEvent = vi.fn();

function webhookRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/billing/webhook", {
    method: "POST",
    headers: { "stripe-signature": "t=1,v1=test" },
    body: "{}",
  });
}

/** Make the (mocked) Stripe signature check yield this event. */
function receiveEvent(type: string, object: Record<string, unknown>) {
  constructEvent.mockReturnValue({ type, data: { object } });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
  mockGetStripe.mockReturnValue({ webhooks: { constructEvent } } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/billing/webhook", () => {
  it("answers 404 and does nothing while legacy billing is inactive", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");

    const response = await POST(
      new NextRequest("http://localhost:3000/api/billing/webhook", {
        method: "POST",
        headers: { "stripe-signature": "sig" },
        body: "{}",
      }),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found" });
    expect(mockGetStripe).not.toHaveBeenCalled();
    expect(constructEvent).not.toHaveBeenCalled();
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(mockPrisma.organization.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a request without a signature", async () => {
    const response = await POST(
      new NextRequest("http://localhost:3000/api/billing/webhook", {
        method: "POST",
        body: "{}",
      }),
    );

    expect(response.status).toBe(400);
  });

  describe("checkout.session.completed", () => {
    it("activates the plan and clears the suspension without touching isActive", async () => {
      receiveEvent("checkout.session.completed", {
        payment_status: "paid",
        subscription: "sub_1",
        metadata: { organizationId: "org-1", plan: "professional" },
      });

      const response = await POST(webhookRequest());

      expect(response.status).toBe(200);
      expect(mockPrisma.organization.update).toHaveBeenCalledTimes(1);
      const args = mockPrisma.organization.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: "org-1" });
      // Stripe does not guarantee event order: when customer.subscription.updated
      // arrives first it finds no org (no subscription id yet) and clears nothing,
      // so the completed event has to clear the billing suspension itself.
      expect(args.data).toEqual({
        plan: "professional",
        stripeSubscriptionId: "sub_1",
        maxAssets: 5000,
        maxUsers: 25,
        entitlements: {
          features: [
            "api_keys",
            "procurement",
            "advanced_reports",
            "tco_dashboard",
            "custom_fields",
            "workflow_automation",
          ],
          maxAssets: 5000,
          maxUsers: 25,
        },
        suspendedAt: null,
      });
      expect(args.data).not.toHaveProperty("isActive");
    });

    it("records unlimited enterprise entitlements", async () => {
      receiveEvent("checkout.session.completed", {
        payment_status: "paid",
        subscription: "sub_1",
        metadata: { organizationId: "org-1", plan: "enterprise" },
      });

      await POST(webhookRequest());

      const args = mockPrisma.organization.update.mock.calls[0][0];
      expect(args.data).toMatchObject({
        maxAssets: 999999,
        maxUsers: 999999,
        entitlements: { maxAssets: null, maxUsers: null },
      });
      expect(
        (args.data as { entitlements: { features: string[] } }).entitlements
          .features,
      ).toContain("scim");
    });

    it("grants the plan for a no_payment_required session", async () => {
      receiveEvent("checkout.session.completed", {
        payment_status: "no_payment_required",
        subscription: "sub_1",
        metadata: { organizationId: "org-1", plan: "professional" },
      });

      await POST(webhookRequest());

      expect(mockPrisma.organization.update).toHaveBeenCalledTimes(1);
    });

    it("does not grant the plan while the payment is unpaid", async () => {
      receiveEvent("checkout.session.completed", {
        payment_status: "unpaid",
        subscription: "sub_1",
        metadata: { organizationId: "org-1", plan: "professional" },
      });

      const response = await POST(webhookRequest());

      expect(response.status).toBe(200);
      expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    });

    it("ignores a session without organization or a known plan", async () => {
      receiveEvent("checkout.session.completed", {
        payment_status: "paid",
        subscription: "sub_1",
        metadata: { organizationId: "org-1", plan: "platinum" },
      });

      const response = await POST(webhookRequest());

      expect(response.status).toBe(200);
      expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    });
  });

  describe("checkout.session.async_payment_succeeded", () => {
    it("grants the plan once the delayed payment succeeds", async () => {
      receiveEvent("checkout.session.async_payment_succeeded", {
        payment_status: "paid",
        subscription: "sub_1",
        metadata: { organizationId: "org-1", plan: "professional" },
      });

      const response = await POST(webhookRequest());

      expect(response.status).toBe(200);
      expect(mockPrisma.organization.update).toHaveBeenCalledTimes(1);
      const args = mockPrisma.organization.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: "org-1" });
      expect(args.data).toMatchObject({
        plan: "professional",
        stripeSubscriptionId: "sub_1",
        suspendedAt: null,
      });
    });
  });

  describe("checkout.session.async_payment_failed", () => {
    it("logs the failure and grants nothing", async () => {
      receiveEvent("checkout.session.async_payment_failed", {
        id: "cs_1",
        payment_status: "unpaid",
        subscription: "sub_1",
        metadata: { organizationId: "org-1", plan: "professional" },
      });

      const response = await POST(webhookRequest());

      expect(response.status).toBe(200);
      expect(mockPrisma.organization.update).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe("customer.subscription.deleted", () => {
    it("starts the read-only grace period without deactivating the org", async () => {
      receiveEvent("customer.subscription.deleted", { id: "sub_1" });

      const response = await POST(webhookRequest());

      expect(response.status).toBe(200);
      expect(mockPrisma.organization.updateMany).toHaveBeenCalledTimes(1);
      const args = mockPrisma.organization.updateMany.mock.calls[0][0];
      expect(args?.where).toEqual({ stripeSubscriptionId: "sub_1" });
      expect(args?.data).toEqual({
        plan: "starter",
        stripeSubscriptionId: null,
        maxAssets: 100,
        maxUsers: 3,
        entitlements: { features: [], maxAssets: 100, maxUsers: 3 },
        suspendedAt: expect.any(Date),
      });
      expect(args?.data).not.toHaveProperty("isActive");
    });
  });

  describe("customer.subscription.updated", () => {
    it("clears the suspension on reactivation without touching isActive", async () => {
      mockPrisma.organization.findFirst.mockResolvedValue({
        id: "org-1",
      } as never);
      receiveEvent("customer.subscription.updated", {
        id: "sub_1",
        status: "active",
        items: { data: [{ price: { id: "price_pro" } }] },
      });

      const response = await POST(webhookRequest());

      expect(response.status).toBe(200);
      expect(mockPrisma.organization.update).toHaveBeenCalledTimes(1);
      const args = mockPrisma.organization.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: "org-1" });
      expect(args.data).toEqual({
        plan: "professional",
        maxAssets: 5000,
        maxUsers: 25,
        entitlements: {
          features: [
            "api_keys",
            "procurement",
            "advanced_reports",
            "tco_dashboard",
            "custom_fields",
            "workflow_automation",
          ],
          maxAssets: 5000,
          maxUsers: 25,
        },
        suspendedAt: null,
      });
      expect(args.data).not.toHaveProperty("isActive");
    });

    it.each(["past_due", "unpaid", "incomplete_expired"])(
      "starts the read-only grace period for a %s subscription",
      async (status) => {
        mockPrisma.organization.findFirst.mockResolvedValue({
          id: "org-1",
        } as never);
        receiveEvent("customer.subscription.updated", {
          id: "sub_1",
          status,
          items: { data: [{ price: { id: "price_pro" } }] },
        });

        await POST(webhookRequest());

        expect(mockPrisma.organization.update).not.toHaveBeenCalled();
        expect(mockPrisma.organization.updateMany).toHaveBeenCalledTimes(1);
        const args = mockPrisma.organization.updateMany.mock.calls[0][0];
        // Never restarts a grace period that is already running.
        expect(args?.where).toEqual({
          stripeSubscriptionId: "sub_1",
          suspendedAt: null,
        });
        expect(args?.data).toEqual({ suspendedAt: expect.any(Date) });
      },
    );

    it("leaves the org alone for a trialing or incomplete subscription", async () => {
      mockPrisma.organization.findFirst.mockResolvedValue({
        id: "org-1",
      } as never);
      receiveEvent("customer.subscription.updated", {
        id: "sub_1",
        status: "incomplete",
        items: { data: [{ price: { id: "price_pro" } }] },
      });

      await POST(webhookRequest());

      expect(mockPrisma.organization.update).not.toHaveBeenCalled();
      expect(mockPrisma.organization.updateMany).not.toHaveBeenCalled();
    });

    it("leaves the org alone for an unknown price", async () => {
      mockPrisma.organization.findFirst.mockResolvedValue({
        id: "org-1",
      } as never);
      receiveEvent("customer.subscription.updated", {
        id: "sub_1",
        status: "active",
        items: { data: [{ price: { id: "price_unknown" } }] },
      });

      await POST(webhookRequest());

      expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    });
  });
});
