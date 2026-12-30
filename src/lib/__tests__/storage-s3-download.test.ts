import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { S3StorageProvider } from "@/lib/storage/s3";

// Against a real HTTP server: whether an abort reaches a body that has already
// started is a property of the client, which a mock would only repeat.
let server: Server | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

async function bucket(
  answer: (res: ServerResponse) => void,
): Promise<S3StorageProvider> {
  server = createServer((_req, res) => answer(res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return new S3StorageProvider({
    bucket: "own",
    endpoint: `http://127.0.0.1:${port}`,
    accessKey: "test",
    secretKey: "test",
  });
}

describe("download from S3", () => {
  it("returns the file", async () => {
    const storage = await bucket((res) => res.end("content"));
    const { buffer } = await storage.download("a.txt");
    expect(buffer.toString()).toBe("content");
  });

  it("gives up on a body that only trickles", async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(300));
    let closed = false;
    const storage = await bucket((res) => {
      const drip = setInterval(() => res.write("x"), 50);
      res.on("close", () => {
        closed = true;
        clearInterval(drip);
      });
    });
    await expect(storage.download("a.txt")).rejects.toThrow();
    await vi.waitFor(() => expect(closed).toBe(true));
  });

  it("stops at a size that nobody can have uploaded", async () => {
    let sent = 0;
    const megabyte = Buffer.alloc(1024 * 1024);
    const storage = await bucket((res) => {
      const more = () => {
        while (!res.destroyed) {
          sent += 1;
          if (!res.write(megabyte)) break;
        }
      };
      res.on("drain", more);
      more();
    });
    await expect(storage.download("a.txt")).rejects.toThrow("too large");
    expect(sent).toBeLessThan(200);
  });
});
