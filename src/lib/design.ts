/** Designs share the existing project file permissions and approval workflow. */
export const DESIGN_KINDS = ["design_sample", "cover", "interior", "epub"] as const;

export function isDesignFile(file: { kind: string }): boolean {
  return (DESIGN_KINDS as readonly string[]).includes(file.kind);
}

/** Authors can open Design as soon as a proposal or finished design is sent. */
export function canOpenDesign(files: { kind: string }[], isStaff: boolean): boolean {
  return isStaff || files.some(isDesignFile);
}

export function previewType(name: string): "image" | "pdf" | "download" {
  const extension = name.split(".").pop()?.toLowerCase();
  if (extension && ["jpg", "jpeg", "png", "webp", "gif", "avif"].includes(extension)) return "image";
  return extension === "pdf" ? "pdf" : "download";
}