import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./", // relative URLs so the static build also works from a GitHub Pages sub-folder
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  server: { proxy: { "/api": "http://127.0.0.1:4280" } }, // `npm run dev` talks to the running gateway
  build: {
    outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 600,
    // Libraries change less often than the app: a separate file stays cached across updates.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "react";
          return "ui"; // Radix, icons, toasts and small helpers
        },
      },
    },
  },
});
