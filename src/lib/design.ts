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
  if (extension && ["jpg", "jpeg", "png", "webp", "gif", "avif"].includes(extension))
    return "image";
  return extension === "pdf" ? "pdf" : "download";
}
export const DESIGN_SAMPLE_TYPES = {
  cover: "Cover",
  interior: "Interior layout",
  ebook: "Ebook",
  general: "General",
} as const;

export type DesignSampleType = keyof typeof DESIGN_SAMPLE_TYPES;

export type DesignChoice = {
  project_id: string;
  design_type: DesignSampleType;
  sample_id: string;
  note: string;
  confirmed_at: string | null;
};

export function designSampleType(file: {
  design_type?: DesignSampleType | null;
}): DesignSampleType {
  return file.design_type ?? "general";
}

export function hasFavouriteForEachType(
  samples: { id: string; design_type?: DesignSampleType | null }[],
  choices: DesignChoice[],
) {
  const offeredTypes = new Set(samples.map(designSampleType));
  return (
    offeredTypes.size > 0 &&
    [...offeredTypes].every((type) =>
      choices.some(
        (choice) =>
          choice.design_type === type &&
          samples.some((file) => file.id === choice.sample_id && designSampleType(file) === type),
      ),
    )
  );
}

export function waitingForFinalDesigns(
  choices: DesignChoice[],
  files: { kind: string; created_at: string }[],
) {
  return choices.some(
    (choice) =>
      choice.confirmed_at !== null &&
      !files.some((file) => {
        const expectedKind = choice.design_type === "ebook" ? "epub" : choice.design_type;
        const compatible =
          choice.design_type === "general"
            ? file.kind !== "design_sample" && isDesignFile(file)
            : file.kind === expectedKind;
        return (
          compatible &&
          new Date(file.created_at).getTime() >= new Date(choice.confirmed_at!).getTime()
        );
      }),
  );
}
