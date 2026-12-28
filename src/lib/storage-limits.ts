const MIB = 1024 * 1024;
export const MAX_UPLOAD_BYTES = 200 * MIB;

const configuredLimit = Number(import.meta.env["VITE_SUPABASE_UPLOAD_LIMIT_MIB"]);
export const storageUploadLimit = Number.isInteger(configuredLimit) && configuredLimit > 0
  ? Math.min(MAX_UPLOAD_BYTES, configuredLimit * MIB)
  : MAX_UPLOAD_BYTES;
export const storageUploadLimitLabel = `${storageUploadLimit / MIB} MB`;
