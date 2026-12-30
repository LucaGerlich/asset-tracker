import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  ours: { download: vi.fn() },
  own: { download: vi.fn() },
  getOrgStorage: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({
  getStorage: vi.fn(async () => storage.ours),
  getOrgStorage: storage.getOrgStorage,
}));
vi.mock("@/lib/logger");

import { streamFilePart } from "@/lib/organization-export/files";
import {
  uploadKey,
  uploadPath,
  type Upload,
} from "@/lib/organization-export/uploads";
import { jsonIn, unzip } from "./helpers/unzip";

const ORG = "7b0f3c52-3f5e-4f1a-9a57-2f0f4f3f6a10";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function upload(n: number, originalName = "image.jpg"): Upload {
  const uploadedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, n));
  return {
    kind: "asset",
    attachmentId: id(n),
    filename: `${id(n)}.jpg`,
    originalName,
    mimeType: "image/jpeg",
    size: 100,
    uploadedAt,
    key: uploadKey(uploadedAt, id(n)),
    path: uploadPath("asset", id(n), originalName),
  };
}

const notFound = () =>
  Object.assign(new Error("The specified key does not exist."), {
    name: "NoSuchKey",
  });
const enoent = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });
const refused = () =>
  Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });

/** A provider that holds exactly these objects. */
function holding(objects: Record<string, Buffer>, missing = notFound) {
  return async (key: string) => {
    if (!(key in objects)) throw missing();
    return { buffer: objects[key], contentType: "image/jpeg" };
  };
}

function stream(uploads: Upload[], onPacked = vi.fn()) {
  return streamFilePart({
    organizationId: ORG,
    uploads,
    range: { after: "", until: uploads.at(-1)?.key ?? "" },
    onPacked,
  });
}

async function bytes(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(body).arrayBuffer());
}

interface PartManifest {
  range: { after: string; until: string };
  files: { path: string; size: number }[];
  missing: { path: string; reason: string }[];
}

async function archive(body: ReadableStream<Uint8Array>) {
  const files = unzip(await bytes(body));
  return { files, manifest: jsonIn<PartManifest>(files, "manifest.json") };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The organization has its own storage next to ours. */
function connectOwnStorage() {
  storage.getOrgStorage.mockResolvedValue(storage.own);
}

beforeEach(() => {
  vi.resetAllMocks();
  storage.getOrgStorage.mockResolvedValue(storage.ours);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a part of the uploaded files", () => {
  it("holds the files byte for byte, also two with the same name", async () => {
    const first = randomBytes(300_000);
    const second = randomBytes(10);
    const uploads = [upload(1), upload(2)];
    storage.ours.download.mockImplementation(
      holding({ [uploads[0].filename]: first, [uploads[1].filename]: second }),
    );
    const onPacked = vi.fn();

    const { files, manifest } = await archive(stream(uploads, onPacked));

    expect(files.get(`files/asset/${id(1)}/image.jpg`)).toEqual(first);
    expect(files.get(`files/asset/${id(2)}/image.jpg`)).toEqual(second);
    expect(files.size).toBe(3);
    expect(manifest.range).toEqual({ after: "", until: uploads[1].key });
    expect(manifest.files.map((f) => f.size)).toEqual([300_000, 10]);
    expect(manifest.missing).toEqual([]);
    expect(onPacked).toHaveBeenCalledExactlyOnceWith({ files: 2, missing: 0 });
  });

  it("names a missing file and goes on", async () => {
    const uploads = [upload(1), upload(2)];
    storage.ours.download.mockImplementation(
      holding({ [uploads[1].filename]: Buffer.from("there") }, enoent),
    );
    const onPacked = vi.fn();

    const { files, manifest } = await archive(stream(uploads, onPacked));

    expect(files.has(uploads[0].path)).toBe(false);
    expect(files.get(uploads[1].path)?.toString()).toBe("there");
    expect(manifest.missing).toEqual([
      expect.objectContaining({ path: uploads[0].path, reason: "not_found" }),
    ]);
    expect(onPacked).toHaveBeenCalledWith({ files: 1, missing: 1 });
  });

  it("finds a file uploaded before the organization connected its storage", async () => {
    connectOwnStorage();
    const uploads = [upload(1), upload(2)];
    storage.own.download.mockImplementation(
      holding({ [uploads[1].filename]: Buffer.from("own") }),
    );
    storage.ours.download.mockImplementation(
      holding({ [uploads[0].filename]: Buffer.from("earlier") }),
    );

    const { files, manifest } = await archive(stream(uploads));

    expect(files.get(uploads[0].path)?.toString()).toBe("earlier");
    expect(files.get(uploads[1].path)?.toString()).toBe("own");
    expect(manifest.missing).toEqual([]);
  });

  it.each([
    [
      "cannot be reached",
      () => {
        connectOwnStorage();
        storage.own.download.mockRejectedValue(refused());
      },
    ],
    [
      "is rejected as invalid",
      () => {
        storage.getOrgStorage.mockRejectedValue(new Error("failed validation"));
      },
    ],
    [
      "has lost its bucket",
      () => {
        connectOwnStorage();
        storage.own.download.mockRejectedValue(
          Object.assign(new Error("no bucket"), {
            name: "NoSuchBucket",
            $metadata: { httpStatusCode: 404 },
          }),
        );
      },
    ],
  ])(
    "takes ours and says so when the organization's storage %s",
    async (_, arrange) => {
      arrange();
      const uploads = [upload(1), upload(2)];
      storage.ours.download.mockImplementation(
        holding({ [uploads[0].filename]: Buffer.from("ours") }),
      );

      const { files, manifest } = await archive(stream(uploads));

      expect(files.get(uploads[0].path)?.toString()).toBe("ours");
      expect(manifest.missing).toEqual([
        expect.objectContaining({
          path: uploads[1].path,
          reason: "customer_storage_unreachable",
        }),
      ]);
    },
  );

  it("stops asking a storage that keeps failing", async () => {
    connectOwnStorage();
    storage.own.download.mockRejectedValue(refused());
    storage.ours.download.mockRejectedValue(notFound());
    const uploads = [1, 2, 3, 4, 5, 6].map((n) => upload(n));

    const { manifest } = await archive(stream(uploads));

    expect(storage.own.download).toHaveBeenCalledTimes(3);
    expect(manifest.missing.map((m) => m.reason)).toEqual(
      Array(6).fill("customer_storage_unreachable"),
    );
  });

  it("does not wait forever for the organization's storage", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    connectOwnStorage();
    storage.own.download.mockReturnValue(new Promise(() => {}));
    storage.ours.download.mockImplementation(
      holding({ [upload(1).filename]: Buffer.from("ours") }),
    );

    const done = archive(stream([upload(1)]));
    await vi.advanceTimersByTimeAsync(60_000);

    expect((await done).files.get(upload(1).path)?.toString()).toBe("ours");
  });

  it.each([
    ["the first file", 0],
    ["a later file", 1],
  ])("breaks off when our storage fails at %s", async (_, good) => {
    const uploads = [upload(1), upload(2)];
    for (let n = 0; n < good; n++) {
      storage.ours.download.mockResolvedValueOnce({
        buffer: randomBytes(10),
        contentType: "image/jpeg",
      });
    }
    storage.ours.download.mockRejectedValue(new Error("SlowDown"));
    const onPacked = vi.fn();

    await expect(bytes(stream(uploads, onPacked))).rejects.toThrow();
    expect(onPacked).not.toHaveBeenCalled();
  });

  it("reads the next file only when the previous one has mostly left", async () => {
    const uploads = [1, 2, 3, 4].map((n) => upload(n));
    storage.ours.download.mockImplementation(async () => ({
      buffer: randomBytes(2_000_000),
      contentType: "image/jpeg",
    }));
    const reader = stream(uploads).getReader();

    await reader.read();
    await settle();

    expect(storage.ours.download).toHaveBeenCalledTimes(1);
    await reader.cancel();
  });

  it("stops reading when the client goes away", async () => {
    const uploads = [1, 2, 3, 4].map((n) => upload(n));
    storage.ours.download.mockImplementation(async () => ({
      buffer: randomBytes(2_000_000),
      contentType: "image/jpeg",
    }));
    const onPacked = vi.fn();
    const reader = stream(uploads, onPacked).getReader();

    await reader.read();
    await reader.cancel();
    await settle();

    expect(storage.ours.download).toHaveBeenCalledTimes(1);
    expect(onPacked).not.toHaveBeenCalled();
  });

  it("is an archive with only its list when the range holds nothing", async () => {
    const { files, manifest } = await archive(stream([]));

    expect([...files.keys()]).toEqual(["manifest.json"]);
    expect(manifest.files).toEqual([]);
  });
});
