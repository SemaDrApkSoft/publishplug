/**
 * Word (.docx) import/export for the manuscript editor. Browser-only:
 * import this module dynamically from event handlers.
 */
import type { JSONContent } from "@tiptap/react";

export async function docxToHtml(file: File): Promise<string> {
  const mammoth = await import("mammoth");
  const buf = await file.arrayBuffer();
  const res = await mammoth.convertToHtml({ arrayBuffer: buf });
  return res.value;
}

export async function contentToDocx(title: string, author: string, doc: JSONContent): Promise<Blob> {
  const d = await import("docx");
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, LevelFormat } = d;
  const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];

  const runs = (node: JSONContent): InstanceType<typeof TextRun>[] =>
    (node.content ?? []).flatMap((c) => {
      if (c.type === "hardBreak") return [new TextRun({ text: "", break: 1 })];
      if (c.type !== "text") return [];
      const marks = new Set((c.marks ?? []).map((m) => m.type));
      return [
        new TextRun({
          text: c.text ?? "",
          bold: marks.has("bold"),
          italics: marks.has("italic"),
          strike: marks.has("strike"),
          ...(marks.has("underline") ? { underline: {} } : {}),
        }),
      ];
    });

  const blocks = (nodes: JSONContent[] = [], list?: { kind: "bullet" | "number"; level: number }, quote = false): InstanceType<typeof Paragraph>[] =>
    nodes.flatMap((n) => {
      switch (n.type) {
        case "heading":
          return [new Paragraph({ children: runs(n), heading: headings[Math.min(3, Math.max(0, Number(n.attrs?.["level"] ?? 1) - 1))] ?? HeadingLevel.HEADING_1 })];
        case "paragraph":
          return [
            new Paragraph({
              children: runs(n),
              spacing: { after: 160, line: 320 },
              ...(quote ? { indent: { left: 720 } } : {}),
              ...(list
                ? list.kind === "bullet"
                  ? { bullet: { level: list.level } }
                  : { numbering: { reference: "numbered", level: list.level } }
                : {}),
            }),
          ];
        case "bulletList":
        case "orderedList": {
          const kind = n.type === "bulletList" ? "bullet" : "number";
          const level = list ? list.level + 1 : 0;
          return (n.content ?? []).flatMap((li) => blocks(li.content, { kind, level }, quote));
        }
        case "blockquote":
          return blocks(n.content, list, true);
        case "horizontalRule":
          return [new Paragraph({ children: [new TextRun("* * *")], alignment: AlignmentType.CENTER })];
        default:
          return n.content ? blocks(n.content, list, quote) : [];
      }
    });

  const document = new Document({
    creator: author || "Publish Plug author",
    title,
    numbering: {
      config: [
        {
          reference: "numbered",
          levels: [0, 1, 2].map((level) => ({
            level,
            format: LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [
      {
        children: [
          new Paragraph({ children: [new TextRun({ text: title, bold: true, size: 48 })], alignment: AlignmentType.CENTER, spacing: { after: 240 } }),
          ...(author ? [new Paragraph({ children: [new TextRun({ text: author, size: 28 })], alignment: AlignmentType.CENTER, spacing: { after: 480 } })] : []),
          ...blocks(doc.content),
        ],
      },
    ],
  });
  return Packer.toBlob(document);
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
