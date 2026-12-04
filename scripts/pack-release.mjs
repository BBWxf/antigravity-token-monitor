import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const pkg = JSON.parse(
  fs.readFileSync(path.join(rootDir, "package.json"), "utf8"),
);
const version = pkg.version || "1.0.0";

const releaseDir = path.join(rootDir, "release");
const stageDir = path.join(releaseDir, "stage");
const pluginStageDir = path.join(stageDir, "token-monitor");
const zipPath = path.join(releaseDir, `token-monitor-v${version}.zip`);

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

for (const file of ["server.cjs", "app.html"]) {
  if (!fs.existsSync(path.join(rootDir, "dist", file))) {
    throw new Error(`Missing dist/${file}. Run npm run build first.`);
  }
}

fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(pluginStageDir, { recursive: true });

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
    copyPath(src, path.join(pluginStageDir, item));
  }
}

const distTarget = path.join(pluginStageDir, "dist");
fs.mkdirSync(distTarget, { recursive: true });
fs.copyFileSync(
  path.join(rootDir, "dist", "server.cjs"),
  path.join(distTarget, "server.cjs"),
);
fs.copyFileSync(
  path.join(rootDir, "dist", "app.html"),
  path.join(distTarget, "app.html"),
);

const installBat = [
  "@echo off",
  "setlocal",
  "chcp 65001 >nul",
  "echo ================================================",
  "echo   Antigravity Token Monitor Plugin Installer",
  "echo ================================================",
  "echo.",
  "where node >nul 2>nul",
  "if errorlevel 1 (",
  "  echo [ERROR] Node.js was not found in PATH.",
  "  echo Please install Node.js ^(v22+ recommended^) from https://nodejs.org/ and retry.",
  "  echo.",
  "  pause",
  "  exit /b 1",
  ")",
  'set "SRC_DIR=%~dp0token-monitor"',
  'set "DEST_DIR=%USERPROFILE%\\.gemini\\config\\plugins\\token-monitor"',
  'if not exist "%SRC_DIR%\\plugin.json" (',
  "  echo [ERROR] token-monitor folder not found next to install.bat.",
  "  pause",
  "  exit /b 1",
  ")",
  'echo Installing to: "%DEST_DIR%"',
  'if not exist "%USERPROFILE%\\.gemini\\config\\plugins" mkdir "%USERPROFILE%\\.gemini\\config\\plugins"',
  'xcopy "%SRC_DIR%" "%DEST_DIR%\\" /E /I /Y >nul',
  "if errorlevel 1 (",
  "  echo [ERROR] Failed to copy plugin files.",
  "  pause",
  "  exit /b 1",
  ")",
  "echo.",
  "echo [OK] Installed successfully!",
  'echo Next: Open Antigravity App, refresh "MCP Servers" in Settings ^(or restart Antigravity^),',
  'echo then open "Token Monitor" from the left sidebar or the "+" menu in the right pane.',
  "echo.",
  "pause",
  "",
].join("\r\n");

fs.writeFileSync(path.join(stageDir, "install.bat"), installBat, "utf8");

if (fs.existsSync(zipPath)) {
  fs.rmSync(zipPath, { force: true });
}

execFileSync(
  "powershell.exe",
  [
    "-NoProfile",
    "-Command",
    `Compress-Archive -Path '${stageDir}\\*' -DestinationPath '${zipPath}' -Force`,
  ],
  { stdio: "inherit" },
);

fs.rmSync(stageDir, { recursive: true, force: true });

const stat = fs.statSync(zipPath);
if (stat.size <= 0) {
  throw new Error("Release zip is empty");
}
console.log(`Created release archive: ${zipPath} (${stat.size} bytes)`);
