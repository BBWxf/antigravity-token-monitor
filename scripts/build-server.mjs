import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));

await esbuild.build({
  entryPoints: [path.join(rootDir, "src", "server", "index.ts")],
  outfile: path.join(rootDir, "dist", "server.cjs"),
  bundle: true,
  platform: "node",
  target: "node18",
  format: "cjs",
  external: ["node:sqlite"],
  define: {
    __TM_VERSION__: JSON.stringify(pkg.version),
  },
  sourcemap: false,
  minify: false,
  logLevel: "info",
});
