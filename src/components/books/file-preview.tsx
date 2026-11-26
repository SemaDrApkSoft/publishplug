import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, FileText, Loader2, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import type { ProjectFile } from "@/lib/books";
import { previewType } from "@/lib/design";

export function FilePreview({ file }: { file: ProjectFile }) {
  const [open, setOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const type = previewType(file.name);
  const { data: url, isPending, error, refetch } = useQuery({
    queryKey: ["file-preview", file.storage_path],
    queryFn: async () => {
      const result = await supabase.storage.from("project-files").createSignedUrl(file.storage_path, 3600);
      if (result.error) throw result.error;
      if (!result.data) throw new Error("Could not load preview");
      return result.data.signedUrl;
    },
    staleTime: 45 * 60 * 1000,
    refetchInterval: 45 * 60 * 1000,
  });

  const content = (expanded: boolean) => {
    if (isPending) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
    if (error || !url) return <Button variant="outline" onClick={() => void refetch()}>Retry preview</Button>;
    if (type === "image" && !imageFailed) return <img src={url} alt={file.name} className={expanded ? "h-full w-full object-contain" : "h-64 w-full object-contain"} onError={() => setImageFailed(true)} />;
    if (type === "pdf" && expanded) return <iframe src={url} title={`Preview of ${file.name}`} className="h-full w-full border-0" />;
    return <div className="flex flex-col items-center gap-3 text-muted-foreground"><FileText className="h-10 w-10" /><span className="text-sm">{type === "pdf" ? "PDF document" : "Preview unavailable for this format"}</span>{expanded && <Button variant="outline" asChild><a href={url} target="_blank" rel="noopener noreferrer"><Download /> Open / download</a></Button>}</div>;
  };

  return (
    <>
      <div className="mb-3 flex h-64 items-center justify-center overflow-hidden rounded-lg bg-muted">{content(false)}</div>
      <Button variant="outline" size="sm" className="mb-3" onClick={() => setOpen(true)} disabled={isPending || !!error} aria-label={`Preview ${file.name}`}><Eye /> Preview</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex h-[85dvh] max-w-5xl flex-col">
          <DialogTitle className="break-words pr-6">{file.name}</DialogTitle>
          <DialogDescription>{file.kind === "design_sample" ? `Design option ${file.version}` : `Version ${file.version}`}</DialogDescription>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted">{content(true)}</div>
          {url && <Button variant="outline" asChild><a href={url} target="_blank" rel="noopener noreferrer"><Download /> Open / download original</a></Button>}
        </DialogContent>
      </Dialog>
    </>
  );
}