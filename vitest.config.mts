import { configDefaults, defineConfig } from "vitest/config";

// .claude holds other checkouts of this repo.
export default defineConfig({ test: { exclude: [...configDefaults.exclude, ".claude/**"] } });
