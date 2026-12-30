import { Readable } from "node:stream";

const CHUNK_BYTES = 64 * 1024;

/** A buffer as a stream that hands it out piece by piece, without copies. */
export function inChunks(buffer: Buffer): Readable {
  let offset = 0;
  return new Readable({
    read() {
      if (offset >= buffer.length) {
        this.push(null);
        return;
      }
      const chunk = buffer.subarray(offset, offset + CHUNK_BYTES);
      offset += chunk.length;
      this.push(chunk);
    },
  });
}

/**
 * A response body that reads the source only as fast as the client takes it.
 * A destroyed source breaks the download off; it never ends it early.
 */
export function toResponseBody(
  source: Readable,
  onCancel: () => void = () => {},
): ReadableStream<Uint8Array> {
  // The error reaches the client through the iterator below.
  source.on("error", () => {});
  const chunks = source[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value as Uint8Array);
    },
    cancel() {
      onCancel();
      source.destroy();
    },
  });
}
