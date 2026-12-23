import { spawn } from "node:child_process";
import { access } from "node:fs/promises";

const DEFAULT_CHROME =
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export async function chromeAvailable(chromePath = DEFAULT_CHROME) {
  try {
    await access(chromePath);
    return true;
  } catch {
    return false;
  }
}

export function dumpDom(url, { chromePath = DEFAULT_CHROME, budgetMs = 14000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      chromePath,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--disable-extensions",
        `--virtual-time-budget=${budgetMs}`,
        "--dump-dom",
        url,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Chrome timeout for ${url}`));
    }, budgetMs + 20000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (!stdout || stdout.length < 200) {
        reject(new Error(`Chrome dump failed for ${url} (${code}): ${stderr.slice(0, 240)}`));
        return;
      }
      resolve(stdout);
    });
  });
}
