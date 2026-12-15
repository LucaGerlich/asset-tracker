import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/logger");

const afterMock = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after: afterMock }));

const processEmailQueue = vi.hoisted(() => vi.fn());
vi.mock("@/lib/email/service", () => ({ processEmailQueue }));

import { notifyAfterResponse } from "@/lib/email/after-response";

beforeEach(() => {
  vi.clearAllMocks();
  processEmailQueue.mockResolvedValue({
    processed: 1,
    succeeded: 1,
    failed: 0,
  });
});

describe("notifyAfterResponse", () => {
  it("does nothing for an empty list", () => {
    notifyAfterResponse([]);

    expect(afterMock).not.toHaveBeenCalled();
    expect(processEmailQueue).not.toHaveBeenCalled();
  });

  it("defers sending of exactly the given ids to after()", async () => {
    notifyAfterResponse(["a", "b"]);

    expect(afterMock).toHaveBeenCalledTimes(1);
    expect(processEmailQueue).not.toHaveBeenCalled();

    await afterMock.mock.calls[0][0]();
    expect(processEmailQueue).toHaveBeenCalledWith({ ids: ["a", "b"] });
  });

  it("swallows send errors so the response is never affected", async () => {
    processEmailQueue.mockRejectedValue(new Error("db down"));
    notifyAfterResponse(["a"]);

    await expect(afterMock.mock.calls[0][0]()).resolves.toBeUndefined();
  });

  it("sends directly when after() is unavailable", async () => {
    afterMock.mockImplementation(() => {
      throw new Error("outside request scope");
    });

    notifyAfterResponse(["a"]);
    await Promise.resolve();

    expect(processEmailQueue).toHaveBeenCalledWith({ ids: ["a"] });
  });
});
