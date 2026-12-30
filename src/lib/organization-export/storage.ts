/**
 * Where an upload is read for an export: the organization's own storage if it
 * has one, then ours. A file that was uploaded before the organization
 * connected its storage is still in ours.
 */
import { logger } from "@/lib/logger";
import { getOrgStorage, getStorage, type StorageProvider } from "@/lib/storage";

export type MissingReason = "not_found" | "customer_storage_unreachable";

export type UploadContent = { buffer: Buffer } | { missing: MissingReason };

const OWN_STORAGE_TIMEOUT_MS = 30_000;
/** A storage that fails this often in a row is not asked again. */
const OWN_STORAGE_FAILURES = 3;

interface StorageError {
  name?: string;
  code?: string;
  statusCode?: number;
  $metadata?: { httpStatusCode?: number };
}

/** Only "this object does not exist"; a missing bucket is a broken storage. */
function isMissingObject(error: unknown): boolean {
  const { name, code, statusCode, $metadata } = (error ?? {}) as StorageError;
  if (name === "NoSuchBucket" || code === "ContainerNotFound") return false;
  return (
    code === "ENOENT" ||
    name === "NoSuchKey" ||
    statusCode === 404 ||
    $metadata?.httpStatusCode === 404
  );
}

function withTimeout<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Storage did not answer in time")),
      milliseconds,
    );
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Returns a reader for the organization's uploads. It throws when our own
 * storage fails: a file we cannot read must break the export, not shorten it.
 */
export async function openUploadReader(
  organizationId: string,
): Promise<(filename: string) => Promise<UploadContent>> {
  const ours = await getStorage();
  let own: StorageProvider | null = null;
  let ownFailures = 0;
  try {
    const configured = await getOrgStorage(organizationId);
    if (configured !== ours) own = configured;
  } catch (error) {
    ownFailures = OWN_STORAGE_FAILURES;
    logger.warn("Export: organization storage is not usable", {
      organizationId,
      error,
    });
  }

  return async (filename) => {
    let ownFailed = ownFailures > 0;
    if (own && ownFailures < OWN_STORAGE_FAILURES) {
      try {
        const { buffer } = await withTimeout(
          own.download(filename),
          OWN_STORAGE_TIMEOUT_MS,
        );
        ownFailures = 0;
        return { buffer };
      } catch (error) {
        if (isMissingObject(error)) {
          ownFailures = 0;
          ownFailed = false;
        } else {
          ownFailures += 1;
          ownFailed = true;
          logger.warn("Export: read from organization storage failed", {
            organizationId,
            filename,
            error,
          });
        }
      }
    }
    try {
      const { buffer } = await ours.download(filename);
      return { buffer };
    } catch (error) {
      if (!isMissingObject(error)) throw error;
      return {
        missing: ownFailed ? "customer_storage_unreachable" : "not_found",
      };
    }
  };
}
