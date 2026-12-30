import { rmSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";

// The local provider takes its folder from the working directory on import.
const folder = await vi.hoisted(async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "storage-list-"));
  const before = process.cwd();
  process.chdir(root);
  return { root, before };
});

const s3 = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function () {
    return { send: s3.send };
  }),
  ListObjectsV2Command: vi.fn(function (input: object) {
    return { input };
  }),
}));

import { LocalStorageProvider } from "@/lib/storage/local";
import { S3StorageProvider } from "@/lib/storage/s3";
import { AzureStorageProvider } from "@/lib/storage/azure";

afterAll(() => {
  process.chdir(folder.before);
  rmSync(folder.root, { recursive: true, force: true });
});

const byKey = (files: { key: string; size: number }[]) =>
  [...files].sort((a, b) => a.key.localeCompare(b.key));

describe("list on the local disk", () => {
  const local = new LocalStorageProvider();

  it("is empty while nothing was ever uploaded", async () => {
    await expect(local.list("org-")).resolves.toEqual([]);
    await expect(local.list("thumbs/org-")).resolves.toEqual([]);
  });

  it("finds the files that start with the prefix, and their sizes", async () => {
    for (const [key, text] of [
      ["org-one.png", "1"],
      ["org-two.pdf", "22"],
      ["other-one.png", "333"],
      ["thumbs/org-one_list.webp", "4444"],
      ["thumbs/other-one_list.webp", "55555"],
    ]) {
      await local.upload(key, Buffer.from(text), "text/plain");
    }

    expect(byKey(await local.list("org-"))).toEqual([
      { key: "org-one.png", size: 1 },
      { key: "org-two.pdf", size: 2 },
    ]);
    await expect(local.list("thumbs/org-")).resolves.toEqual([
      { key: "thumbs/org-one_list.webp", size: 4 },
    ]);
    await expect(local.list("missing-")).resolves.toEqual([]);
  });
});

describe("list on S3", () => {
  const provider = new S3StorageProvider({ bucket: "files" });
  beforeEach(() => s3.send.mockReset());

  it("reads every page", async () => {
    s3.send
      .mockResolvedValueOnce({
        Contents: [{ Key: "org-one.png", Size: 1 }],
        IsTruncated: true,
        NextContinuationToken: "next",
      })
      .mockResolvedValueOnce({
        Contents: [{ Key: "org-two.pdf", Size: 2 }],
        IsTruncated: false,
      });

    await expect(provider.list("org-")).resolves.toEqual([
      { key: "org-one.png", size: 1 },
      { key: "org-two.pdf", size: 2 },
    ]);
    expect(s3.send.mock.calls.map(([command]) => command.input)).toEqual([
      { Bucket: "files", Prefix: "org-" },
      { Bucket: "files", Prefix: "org-", ContinuationToken: "next" },
    ]);
  });

  it("is empty when nothing matches", async () => {
    s3.send.mockResolvedValueOnce({ IsTruncated: false });
    await expect(provider.list("org-")).resolves.toEqual([]);
  });

  it("fails rather than stop early when a page does not say where to go on", async () => {
    s3.send.mockResolvedValueOnce({ Contents: [], IsTruncated: true });
    await expect(provider.list("org-")).rejects.toThrow("continuation");
  });
});

describe("list on Azure", () => {
  it("asks for the prefix and takes every blob", async () => {
    vi.stubEnv("STORAGE_AZURE_CONTAINER", "files");
    vi.stubEnv("STORAGE_AZURE_CONNECTION_STRING", "not-used");
    const listBlobsFlat = vi.fn(async function* () {
      yield { name: "org-one.png", properties: { contentLength: 1 } };
      yield { name: "org-two.pdf", properties: { contentLength: 2 } };
    });
    const provider = new AzureStorageProvider();
    Object.assign(provider, { containerClient: { listBlobsFlat } });

    await expect(provider.list("org-")).resolves.toEqual([
      { key: "org-one.png", size: 1 },
      { key: "org-two.pdf", size: 2 },
    ]);
    expect(listBlobsFlat).toHaveBeenCalledWith({ prefix: "org-" });
    vi.unstubAllEnvs();
  });
});
