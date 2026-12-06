ALTER TABLE public.project_files DROP CONSTRAINT IF EXISTS project_files_kind_check;

ALTER TABLE public.project_files
  ADD CONSTRAINT project_files_kind_check
  CHECK (kind IN ('manuscript','audio','transcript','consent','cover','interior','epub','audio_final','reference','design_sample'));