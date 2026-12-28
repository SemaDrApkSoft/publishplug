import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { EditorContent, useEditor, type Editor, type JSONContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { toast } from "sonner";
import {
  Bold,
  Check,
  CloudOff,
  FileDown,
  FileUp,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Loader2,
  Minus,
  Quote,
  Redo2,
  Underline,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { ProjectFile } from "@/lib/books";
import { countWords } from "@/lib/writing";
import { manuscriptQuery } from "@/lib/workspace";
import { cn } from "@/lib/utils";

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";

const AUTOSAVE_MS = 1500;

export function ManuscriptEditor({
  projectId,
  title,
  author,
  readOnly,
  sourceFile,
  onClearSource,
}: {
  projectId: string;
  title: string;
  author: string;
  readOnly: boolean;
  sourceFile?: ProjectFile | undefined;
  onClearSource: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: row } = useSuspenseQuery(manuscriptQuery(projectId));
  const [state, setState] = useState<SaveState>("saved");
  const [words, setWords] = useState(row?.word_count ?? 0);
  const [savedAt, setSavedAt] = useState<Date | null>(row ? new Date(row.updated_at) : null);
  const [busy, setBusy] = useState<"import" | "export" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const base = useRef(row?.updated_at ?? null);
  const draft = useRef<{ content: JSONContent; word_count: number; persisted: boolean } | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const conflict = useRef(false);
  const locked = useRef(readOnly);
  locked.current = readOnly;

  const save = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    while (inFlight.current) await inFlight.current;
    const snapshot = draft.current;
    if (!snapshot || snapshot.persisted) return true;
    if (conflict.current || locked.current) return false;
    setState("saving");

    const payload = { content: snapshot.content, word_count: snapshot.word_count };
    const update = base.current
      ? supabase.from("manuscripts").update(payload).eq("project_id", projectId).eq("updated_at", base.current)
      : supabase.from("manuscripts").insert({ project_id: projectId, ...payload });
    const request = (async () => {
      try {
        const { data, error } = await update.select().maybeSingle();
        if ((!data && !error) || error?.code === "23505") {
          conflict.current = true;
          setState("conflict");
          return false;
        }
        if (error || !data) throw new Error(error?.message ?? "No saved manuscript returned.");
        snapshot.persisted = true;
        base.current = data.updated_at;
        setSavedAt(new Date(data.updated_at));
        setState(draft.current === snapshot ? "saved" : "dirty");
        queryClient.setQueryData(manuscriptQuery(projectId).queryKey, data);
        return true;
      } catch {
        setState("error");
        return false;
      }
    })();
    inFlight.current = request;
    try {
      return await request;
    } finally {
      inFlight.current = null;
    }
  }, [projectId, queryClient]);

  const initial = row?.content && Object.keys(row.content as object).length ? (row.content as JSONContent) : "";

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: false }),
      Placeholder.configure({ placeholder: "Start writing, paste your text, or import a Word file…" }),
    ],
    content: initial,
    editable: !readOnly,
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { "aria-label": "Manuscript text", class: "focus:outline-none" } },
    onUpdate: ({ editor: ed }) => {
      const words = countWords(ed.getText());
      draft.current = { content: ed.getJSON(), word_count: words, persisted: false };
      setWords(words);
      if (conflict.current) return;
      setState("dirty");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(save, AUTOSAVE_MS);
    },
  });
  useEffect(() => {
    editor?.setEditable(!readOnly, false);
  }, [editor, readOnly]);

  useEffect(() => {
    if (!editor || inFlight.current || !row || row.updated_at === base.current) return;
    if (draft.current && !draft.current.persisted) {
      conflict.current = true;
      setState("conflict");
    } else {
      editor.commands.setContent((row.content as JSONContent) ?? "", { emitUpdate: false });
      base.current = row.updated_at;
      setWords(row.word_count);
      setSavedAt(new Date(row.updated_at));
      toast.info("The shared manuscript has been updated.");
    }
  }, [editor, row]);

  const hasUnsavedChanges = () => !!draft.current && !draft.current.persisted;
  useBlocker({
    enableBeforeUnload: hasUnsavedChanges,
    shouldBlockFn: async () => {
      if (!hasUnsavedChanges() || await save()) return false;
      return !window.confirm("Your manuscript has unsaved edits. Leave this page?");
    },
  });
  useEffect(() => () => {
    if (timer.current) void save();
  }, [save]);

  async function loadSharedVersion() {
    if (!editor || !window.confirm("Replace the text in this editor with the latest shared version? Download Word first to keep your edits.")) return;
    try {
      const latest = await queryClient.fetchQuery({ ...manuscriptQuery(projectId), staleTime: 0 });
      editor.commands.setContent((latest?.content as JSONContent | undefined) ?? "", { emitUpdate: false });
      base.current = latest?.updated_at ?? null;
      draft.current = null;
      conflict.current = false;
      setWords(latest?.word_count ?? 0);
      setSavedAt(latest ? new Date(latest.updated_at) : null);
      setState("saved");
    } catch {
      toast.error("Couldn't load the shared version. Your edits are still in this editor.");
    }
  }

  async function importFile(file: File | undefined) {
    if (!file || !editor) return;
    if (!editor.isEmpty && !window.confirm("Replace what's in the editor with this file?")) return;
    setBusy("import");
    try {
      if (file.name.toLowerCase().endsWith(".docx")) {
        const { docxToHtml } = await import("@/lib/docx");
        editor.commands.setContent(await docxToHtml(file));
      } else {
        const text = await file.text();
        editor.commands.setContent({
          type: "doc",
          content: text
            .split(/\r?\n\s*\r?\n/)
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => ({ type: "paragraph", content: [{ type: "text", text: p.replace(/\r?\n/g, " ") }] })),
        });
      }
      setWords(countWords(editor.getText()));
      if (await save()) {
        toast.success(`Imported ${file.name}`);
        onClearSource();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't read that file");
    } finally {
      setBusy(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function importFromWorkspace() {
    if (!sourceFile) return;
    setBusy("import");
    const { data, error } = await supabase.storage.from("project-files").download(sourceFile.storage_path);
    if (error || !data) {
      toast.error("Couldn't open the uploaded manuscript. Try again.");
      setBusy(null);
      return;
    }
    await importFile(new File([data], sourceFile.name, { type: data.type }));
    setBusy(null);
  }

  async function exportDocx() {
    if (!editor) return;
    setBusy("export");
    try {
      const { contentToDocx, downloadBlob } = await import("@/lib/docx");
      const blob = await contentToDocx(title, author, editor.getJSON());
      downloadBlob(blob, `${title.replace(/[^\w -]+/g, "").trim() || "manuscript"}.docx`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create the Word file");
    } finally {
      setBusy(null);
    }
  }

  const tools: { label: string; icon: typeof Bold; active?: boolean; run: (e: Editor) => void; disabled?: boolean }[] = editor
    ? [
        { label: "Heading", icon: Heading1, active: editor.isActive("heading", { level: 1 }), run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run() },
        { label: "Subheading", icon: Heading2, active: editor.isActive("heading", { level: 2 }), run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
        { label: "Bold", icon: Bold, active: editor.isActive("bold"), run: (e) => e.chain().focus().toggleBold().run() },
        { label: "Italic", icon: Italic, active: editor.isActive("italic"), run: (e) => e.chain().focus().toggleItalic().run() },
        { label: "Underline", icon: Underline, active: editor.isActive("underline"), run: (e) => e.chain().focus().toggleUnderline().run() },
        { label: "Bulleted list", icon: List, active: editor.isActive("bulletList"), run: (e) => e.chain().focus().toggleBulletList().run() },
        { label: "Numbered list", icon: ListOrdered, active: editor.isActive("orderedList"), run: (e) => e.chain().focus().toggleOrderedList().run() },
        { label: "Quote", icon: Quote, active: editor.isActive("blockquote"), run: (e) => e.chain().focus().toggleBlockquote().run() },
        { label: "Scene break", icon: Minus, run: (e) => e.chain().focus().setHorizontalRule().run() },
        { label: "Undo", icon: Undo2, run: (e) => e.chain().focus().undo().run(), disabled: !editor.can().undo() },
        { label: "Redo", icon: Redo2, run: (e) => e.chain().focus().redo().run(), disabled: !editor.can().redo() },
      ]
    : [];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SaveBadge state={state} savedAt={savedAt} readOnly={readOnly} />
          {state === "error" && !readOnly && <Button size="sm" variant="outline" onClick={() => void save()}>Retry save</Button>}
          {state === "conflict" && <Button size="sm" variant="outline" onClick={() => void loadSharedVersion()}>Load shared version</Button>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{words.toLocaleString()} words</span>
          {!readOnly && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept=".docx,.txt"
                className="sr-only"
                aria-label="Import a Word or text file"
                onChange={(e) => importFile(e.target.files?.[0])}
              />
              <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()} disabled={busy !== null}>
                {busy === "import" ? <Loader2 className="animate-spin" /> : <FileUp />} Import Word
              </Button>
            </>
          )}
          <Button variant="outline" size="sm" onClick={exportDocx} disabled={busy !== null || !editor}>
            {busy === "export" ? <Loader2 className="animate-spin" /> : <FileDown />} Download Word
          </Button>
        </div>
      </div>

      {!readOnly && sourceFile && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-paper p-4 text-sm">
          <p>Import <strong>{sourceFile.name}</strong> into the shared manuscript.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={onClearSource}>Cancel</Button>
            <Button size="sm" variant="brand" disabled={busy !== null || !editor} onClick={() => void importFromWorkspace()}>Import into editor</Button>
          </div>
        </div>
      )}
      <div className="mt-4 overflow-hidden rounded-2xl border border-border bg-background">
        {!readOnly && (
          <div role="toolbar" aria-label="Formatting" className="flex flex-wrap gap-1 border-b border-border bg-paper p-2">
            {tools.map((t) => (
              <Button
                key={t.label}
                type="button"
                variant="ghost"
                size="icon"
                className={cn("h-8 w-8", t.active && "bg-brand-soft text-brand-deep")}
                aria-label={t.label}
                aria-pressed={t.active}
                title={t.label}
                disabled={t.disabled}
                onClick={() => editor && t.run(editor)}
              >
                <t.icon />
              </Button>
            ))}
          </div>
        )}
        <div className="manuscript-page mx-auto max-w-3xl px-6 py-8 md:px-10">
          {editor ? <EditorContent editor={editor} /> : <div className="h-[28rem] animate-pulse rounded-xl bg-muted" />}
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Changes save automatically. The team sees the same manuscript and can edit it with you.
      </p>
    </div>
  );
}

function SaveBadge({ state, savedAt, readOnly }: { state: SaveState; savedAt: Date | null; readOnly: boolean }) {
  if (readOnly) return <span className="text-sm text-muted-foreground">Manuscript locked for production</span>;
  const time = savedAt?.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return (
    <span role="status" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
      {state === "saving" && <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</>}
      {state === "dirty" && <>Editing…</>}
      {state === "saved" && <><Check className="h-4 w-4 text-success" /> {time ? `Saved ${time}` : "Nothing saved yet"}</>}
      {state === "conflict" && <><CloudOff className="h-4 w-4 text-destructive" /> The shared manuscript changed. Download Word to keep your edits before loading the shared version.</>}
      {state === "error" && <><CloudOff className="h-4 w-4 text-destructive" /> Not saved — check your connection</>}
    </span>
  );
}
