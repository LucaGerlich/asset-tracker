import { describe, it, expect, vi } from "vitest";

const PrismaClient = vi.hoisted(() =>
  vi.fn(function () {
    return { $extends: vi.fn() };
  }),
);

vi.mock("@prisma/client", () => ({ PrismaClient }));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: vi.fn() }));
vi.mock("pg", () => ({ default: { Pool: vi.fn() } }));

describe("prisma client", () => {
  it("leaves the password hash out of every user row unless it is selected", async () => {
    await import("@/lib/prisma");

    expect(PrismaClient).toHaveBeenCalledWith(
      expect.objectContaining({ omit: { user: { password: true } } }),
    );
  });
});
