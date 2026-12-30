import { describe, expect, it } from "vitest";
import {
  cutIntoParts,
  MAX_PART_BYTES,
  MAX_PART_FILES,
  uploadKey,
  uploadPath,
  uploadsInRange,
  type Upload,
} from "@/lib/organization-export/uploads";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function upload(n: number, size = 1): Upload {
  const uploadedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, n));
  return {
    kind: "asset",
    attachmentId: id(n),
    filename: `${id(n)}.jpg`,
    originalName: "image.jpg",
    mimeType: "image/jpeg",
    size,
    uploadedAt,
    key: uploadKey(uploadedAt, id(n)),
    path: uploadPath("asset", id(n), "image.jpg"),
  };
}

const ids = (uploads: Upload[]) => uploads.map((u) => u.attachmentId);

describe("the path of an upload in the archive", () => {
  it("keeps the original name under the attachment id", () => {
    expect(uploadPath("accessory", id(1), "invoice 2026.pdf")).toBe(
      `files/accessory/${id(1)}/invoice 2026.pdf`,
    );
  });

  it("cuts a long name to 200 characters and keeps the extension", () => {
    const path = uploadPath("asset", id(1), `${"a".repeat(251)}.jpeg`);

    const name = path.split("/")[3];
    expect(name).toHaveLength(200);
    expect(name.endsWith("a.jpeg")).toBe(true);
  });

  it.each([
    ["../../etc/passwd", ".._.._etc_passwd"],
    ["a\\b:c*d?.png", "a_b_c_d_.png"],
    ["..", "file"],
    [".", "file"],
    ["", "file"],
    ["line\nbreak.txt", "line_break.txt"],
  ])("never lets %j leave its folder", (original, safe) => {
    expect(uploadPath("asset", id(1), original)).toBe(
      `files/asset/${id(1)}/${safe}`,
    );
  });
});

describe("cutting uploads into parts", () => {
  it("has no part without uploads", () => {
    expect(cutIntoParts([])).toEqual([]);
  });

  it("starts a new part before the size limit is passed", () => {
    const half = MAX_PART_BYTES / 2;
    const parts = cutIntoParts([
      upload(1, half),
      upload(2, half),
      upload(3, 1),
    ]);

    expect(parts.map((p) => ids(p.uploads))).toEqual([[id(1), id(2)], [id(3)]]);
    expect(parts.map((p) => p.bytes)).toEqual([MAX_PART_BYTES, 1]);
  });

  it("gives a file bigger than the limit a part of its own", () => {
    const parts = cutIntoParts([
      upload(1),
      upload(2, MAX_PART_BYTES + 1),
      upload(3),
    ]);

    expect(parts.map((p) => ids(p.uploads))).toEqual([
      [id(1)],
      [id(2)],
      [id(3)],
    ]);
  });

  it("starts a new part after the file limit", () => {
    const uploads = Array.from({ length: MAX_PART_FILES + 1 }, (_, n) =>
      upload(n),
    );

    expect(cutIntoParts(uploads).map((p) => p.uploads.length)).toEqual([
      MAX_PART_FILES,
      1,
    ]);
  });

  it("describes each part by the range that holds exactly its files", () => {
    const uploads = [1, 2, 3].map((n) => upload(n, MAX_PART_BYTES));
    const parts = cutIntoParts(uploads);

    expect(parts[0].after).toBe("");
    expect(parts[1].after).toBe(parts[0].until);
    for (const part of parts) {
      expect(uploadsInRange(uploads, part.after, part.until)).toEqual(
        part.uploads,
      );
    }
  });

  it("does not move a boundary when files are added or deleted later", () => {
    const uploads = [1, 2, 3, 4].map((n) => upload(n, MAX_PART_BYTES / 2));
    const [first, second] = cutIntoParts(uploads);

    // The first file and the one that ends the first part go, a new one comes.
    const later = [uploads[2], uploads[3], upload(9)];

    expect(ids(uploadsInRange(later, first.after, first.until))).toEqual([]);
    expect(ids(uploadsInRange(later, second.after, second.until))).toEqual([
      id(3),
      id(4),
    ]);
  });

  it("orders uploads of the same moment by id", () => {
    const at = new Date("2026-01-01T00:00:00.000Z");

    expect(uploadKey(at, id(1)) < uploadKey(at, id(2))).toBe(true);
  });
});
