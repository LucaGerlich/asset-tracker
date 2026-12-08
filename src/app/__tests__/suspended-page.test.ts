import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { stubCloudMode } from "../../../tests/setup/cloud-mode";

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/app/suspended/SignOutButton", () => ({ default: () => null }));

import SuspendedPage from "@/app/suspended/page";
import { auth } from "@/lib/auth";

const mockAuth = vi.mocked(auth, true);

const HANDOFF_FORM = 'action="/api/billing/handoff"';
const PORTAL_FORM = 'action="/api/billing/portal"';
const CONTACT_TEXT = "Contact your administrator or support";

async function render(): Promise<string> {
  return renderToStaticMarkup(await SuspendedPage());
}

function signIn(isadmin: boolean): void {
  mockAuth.api.getSession.mockResolvedValue({
    user: { id: "user-1", isadmin },
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  stubCloudMode();
  vi.stubEnv("BILLING_URL", "");
  vi.stubEnv("STRIPE_SECRET_KEY", "");
  signIn(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("/suspended billing entry", () => {
  it("offers an admin the billing handoff when BILLING_URL is set", async () => {
    vi.stubEnv("BILLING_URL", "https://billing.example.com");

    const html = await render();

    expect(html).toContain(HANDOFF_FORM);
    expect(html).toContain("Manage billing");
    expect(html).toContain('method="post"');
    expect(html).not.toContain(PORTAL_FORM);
    expect(html).not.toContain(CONTACT_TEXT);
  });

  it("prefers the handoff over the Stripe portal while both are configured", async () => {
    vi.stubEnv("BILLING_URL", "https://billing.example.com");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");

    const html = await render();

    expect(html).toContain(HANDOFF_FORM);
    expect(html).not.toContain(PORTAL_FORM);
  });

  it("offers an admin the legacy Stripe portal while legacy billing is active", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");

    const html = await render();

    expect(html).toContain(PORTAL_FORM);
    expect(html).toContain("Manage subscription");
    expect(html).not.toContain(HANDOFF_FORM);
  });

  it("falls back to the Stripe portal when BILLING_URL is invalid", async () => {
    vi.stubEnv("BILLING_URL", "https://billing.example.com/not-an-origin");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");

    const html = await render();

    expect(html).toContain(PORTAL_FORM);
    expect(html).not.toContain(HANDOFF_FORM);
  });

  it("tells an admin to contact support when no billing path exists", async () => {
    const html = await render();

    expect(html).toContain(CONTACT_TEXT);
    expect(html).not.toContain("<form");
  });

  it("tells a non-admin to contact an administrator even when billing exists", async () => {
    signIn(false);
    vi.stubEnv("BILLING_URL", "https://billing.example.com");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");

    const html = await render();

    expect(html).toContain(CONTACT_TEXT);
    expect(html).not.toContain(HANDOFF_FORM);
    expect(html).not.toContain(PORTAL_FORM);
  });

  it("shows no billing form without a session", async () => {
    mockAuth.api.getSession.mockResolvedValue(null as never);
    vi.stubEnv("BILLING_URL", "https://billing.example.com");

    const html = await render();

    expect(html).toContain(CONTACT_TEXT);
    expect(html).not.toContain(HANDOFF_FORM);
  });

  it("shows no billing form outside cloud mode, whatever is configured", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");
    vi.stubEnv("BILLING_URL", "https://billing.example.com");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");

    const html = await render();

    expect(html).toContain(CONTACT_TEXT);
    expect(html).not.toContain(HANDOFF_FORM);
    expect(html).not.toContain(PORTAL_FORM);
  });
});
