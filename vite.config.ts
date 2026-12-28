import tailwind from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), ["PUBLISHPLUG_PREVIEW_", "SUPABASE_", "VITE_SUPABASE_"]);
  const url = env["VITE_SUPABASE_URL"];
  const key = env["VITE_SUPABASE_PUBLISHABLE_KEY"];

  if (
    !url || !/^https?:\/\//i.test(url) || !URL.canParse(url) || url === "https://your-project.supabase.co" ||
    !key || key === "your-publishable-key" || key.startsWith("sb_secret_")
  ) {
    throw new Error(
      "Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env or .env.local to your Supabase project URL and publishable key.",
    );
  }

  if (command === "serve") {
    for (const key of ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"]) {
      if (env[key] && !process.env[key]) process.env[key] = env[key];
    }
  }

  const auth = env["PUBLISHPLUG_PREVIEW_AUTH"];
  const rest = env["PUBLISHPLUG_PREVIEW_REST"];
  const storage = env["PUBLISHPLUG_PREVIEW_STORAGE"];
  return {
    resolve: { tsconfigPaths: true, dedupe: ["react", "react-dom", "@tanstack/react-router"] },
    plugins: [
      tanstackStart({ server: { entry: "server" } }),
      ...(command === "build" ? [nitro({ defaultPreset: "node-server" })] : []),
      react(),
      tailwind(),
    ],
    server: {
      ...(auth && rest && storage
        ? {
            proxy: {
              "/auth/v1": { target: auth, rewrite: (path: string) => path.replace(/^\/auth\/v1/, "") },
              "/rest/v1": { target: rest, rewrite: (path: string) => path.replace(/^\/rest\/v1/, "") },
              "/storage/v1": { target: storage, rewrite: (path: string) => path.replace(/^\/storage\/v1/, "") },
            },
          }
        : {}),
    },
  };
});
