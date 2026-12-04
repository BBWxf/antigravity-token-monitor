import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const targetDir = path.join(
  os.homedir(),
  ".gemini",
  "config",
  "plugins",
  "token-monitor",
);

function copyPath(src, dst) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyPath(path.join(src, entry), path.join(dst, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

const requiredDist = ["server.cjs", "app.html"];
for (const file of requiredDist) {
  if (!fs.existsSync(path.join(rootDir, "dist", file))) {
    throw new Error(`Missing dist/${file}. Run build first.`);
  }
}

fs.mkdirSync(targetDir, { recursive: true });

for (const item of [
  "plugin.json",
  "mcp_config.json",
  "README.md",
  "LICENSE",
  "assets",
  "skills",
]) {
  const src = path.join(rootDir, item);
  if (fs.existsSync(src)) {
    copyPath(src, path.join(targetDir, item));
  }
}

const targetDist = path.join(targetDir, "dist");
fs.mkdirSync(targetDist, { recursive: true });
for (const file of requiredDist) {
  fs.copyFileSync(path.join(rootDir, "dist", file), path.join(targetDist, file));
}

console.log(`Installed token-monitor plugin to: ${targetDir}`);
