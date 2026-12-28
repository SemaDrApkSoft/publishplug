import { supabase } from "@/integrations/supabase/client";
import { MAX_UPLOAD_BYTES, storageUploadLimit, storageUploadLimitLabel } from "@/lib/storage-limits";

// Supabase's resumable endpoint expects 6 MiB chunks.
const CHUNK_BYTES = 6 * 1024 * 1024;

export async function uploadBookFile(
  bucket: "project-files" | "interview-consent",
  path: string,
  file: File,
  onProgress?: (percent: number) => void,
  contentType = file.type || "application/octet-stream",
) {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("Larger than 200 MB");
  if (file.size > storageUploadLimit) {
    throw new Error(`Larger than the current ${storageUploadLimitLabel} upload limit`);
  }
  if (file.size <= CHUNK_BYTES) {
    const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType });
    if (error) throw new Error(error.message);
    return;
  }

  const { Upload, DetailedError } = await import("tus-js-client");
  const endpoint = new URL(import.meta.env["VITE_SUPABASE_URL"]);
  if (/^[a-z0-9]+\.supabase\.co$/.test(endpoint.hostname)) {
    endpoint.hostname = endpoint.hostname.replace(/\.supabase\.co$/, ".storage.supabase.co");
  }
  endpoint.pathname = "/storage/v1/upload/resumable";
  endpoint.search = "";
  endpoint.hash = "";

  await new Promise<void>((resolve, reject) => {
    const upload = new Upload(file, {
      endpoint: endpoint.href,
      chunkSize: CHUNK_BYTES,
      retryDelays: [0, 1000, 3000, 5000, 10000, 20000],
      storeFingerprintForResuming: false,
      metadata: { bucketName: bucket, objectName: path, contentType, cacheControl: "3600" },
      async onBeforeRequest(request) {
        const { data, error } = await supabase.auth.getSession();
        if (error || !data.session) throw new Error("Sign in again to upload files.");
        request.setHeader("authorization", `Bearer ${data.session.access_token}`);
        const key = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
        if (key) request.setHeader("apikey", key);
      },
      onProgress(bytesSent, total) {
        if (total > 0) onProgress?.(Math.min(99, Math.floor(bytesSent * 100 / total)));
      },
      onError(error) {
        if (error instanceof DetailedError && error.originalResponse?.getStatus() === 413) {
          reject(new Error("Storage rejected this file because it exceeds the configured upload limit."));
        } else {
          reject(error);
        }
      },
      onSuccess() {
        onProgress?.(100);
        resolve();
      },
    });
    upload.start();
  });
}
