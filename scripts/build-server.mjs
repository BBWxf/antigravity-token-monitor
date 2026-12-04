import esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

await esbuild.build({
  entryPoints: [path.join(rootDir, "src", "server", "index.ts")],
  outfile: path.join(rootDir, "dist", "server.cjs"),
  bundle: true,
  platform: "node",
  target: "node18",
  format: "cjs",
  external: ["node:sqlite"],
  sourcemap: false,
  minify: false,
  logLevel: "info",
});
