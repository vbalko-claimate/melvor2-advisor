import { defineConfig } from "vitest/config";

// Vlastní konfigurace, aby testy nepřevzaly `root` webu.
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
