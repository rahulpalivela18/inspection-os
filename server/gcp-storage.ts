import { Storage } from "@google-cloud/storage";
import { randomBytes } from "crypto";

const projectId = process.env.GCP_PROJECT_ID || "reportgen-494420";
export const bucketName =
  process.env.GCP_BUCKET_NAME || "reportgen-images-rahul";

let storage: any;
let bucket: any;

const creds = process.env.GCP_CREDENTIALS;
if (creds) {
  try {
    const credentials = JSON.parse(creds);
    storage = new Storage({ projectId, credentials });
    bucket = storage.bucket(bucketName);
  } catch (error: any) {}
}

export async function uploadImageToGCP(
  base64Data: string,
  filename: string,
): Promise<string | null> {
  if (!bucket || !base64Data) return null;

  try {
    // Remove data URL prefix if present
    const base64Content = base64Data.replace(/^data:image\/\w+;base64,/, "");
    const buffer = Buffer.from(base64Content, "base64");

    // Generate unique filename with timestamp + random string to prevent collisions
    const randomSuffix = randomBytes(4).toString("hex");
    const uniqueFilename = `${Date.now()}-${randomSuffix}-${filename.replace(/[^a-zA-Z0-9.]/g, "_")}`;
    const file = bucket.file(uniqueFilename);

    // Upload
    await file.save(buffer, {
      contentType: getContentType(filename),
      metadata: {
        cacheControl: "public, max-age=31536000",
      },
    });

    return `https://storage.googleapis.com/${bucketName}/${uniqueFilename}`;
  } catch (error: any) {
    console.error("GCP upload error:", error?.message || error);
    return null;
  }
}

function getContentType(filename: string): string {
  const ext = filename.toLowerCase().split(".").pop();
  const types: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
  };
  return types[ext || "jpg"] || "image/jpeg";
}

export function isGCPUrl(url: string): boolean {
  return url?.includes("storage.googleapis.com") || url?.includes("gs://");
}

/**
 * Unwrap `/api/image-proxy?url=...` back to the underlying GCS URL so DB writes
 * and GC always operate on canonical bucket URLs instead of proxy paths.
 */
export function unwrapProxyUrl(url: string): string {
  if (!url || typeof url !== "string") return url;
  const prefix = "/api/image-proxy?";
  const idx = url.startsWith(prefix) ? 0 : url.indexOf(prefix);
  if (idx === -1) return url;
  if (idx > 0 && !/^https?:\/\//i.test(url)) return url;

  try {
    const target = new URLSearchParams(url.slice(idx + prefix.length)).get(
      "url",
    );
    if (target && isGCPUrl(target)) {
      return target;
    }
  } catch {
    // Malformed query string — fall back to original value
  }
  return url;
}

// The bucket is only initialized when GCP_CREDENTIALS is present. Callers that
// need to enumerate/delete objects must handle `null` (e.g. local dev).
export function getGCPBucket(): any | null {
  return bucket ?? null;
}

// Extract the object name inside OUR bucket from a URL, or null if the URL
// points somewhere else. Handles:
//   https://storage.googleapis.com/<bucket>/<name>
//   gs://<bucket>/<name>
//   /api/image-proxy?url=<encoded bucket URL>
export function gcpObjectNameFromUrl(url: string): string | null {
  if (!url || typeof url !== "string") return null;
  const canonical = unwrapProxyUrl(url);

  const httpsPrefix = `https://storage.googleapis.com/${bucketName}/`;
  if (canonical.startsWith(httpsPrefix)) {
    return decodeURIComponent(
      canonical.slice(httpsPrefix.length).split("?")[0],
    );
  }

  const gsPrefix = `gs://${bucketName}/`;
  if (canonical.startsWith(gsPrefix)) {
    return canonical.slice(gsPrefix.length);
  }

  return null;
}

// Delete a single object by its in-bucket name. Returns true if a delete was
// issued. `ignoreNotFound` keeps a concurrent sweep from throwing.
export async function deleteGCPObject(name: string): Promise<boolean> {
  if (!bucket || !name) return false;
  try {
    await bucket.file(name).delete({ ignoreNotFound: true });
    return true;
  } catch (error: any) {
    console.error(`GCP delete error for ${name}:`, error?.message || error);
    return false;
  }
}
