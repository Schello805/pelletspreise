import fs from "node:fs/promises";
import path from "node:path";
import { getPaths } from "./store.js";
import { createBackup, parseBackup } from "./backup.js";
import { berlinDateKey } from "./settings.js";

export function backupSchedule(projectRoot) {
  const directory = path.join(getPaths({ projectRoot }).dataDir, "backups");
  const marker = path.join(directory, "daily.enabled");
  let lastError = null;
  let queue = Promise.resolve();
  function exclusive(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  async function status() {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const files = entries.filter(entry => entry.isFile() && /^daily-\d{4}-\d{2}-\d{2}\.json\.gz$/.test(entry.name))
      .map(entry => entry.name).sort().reverse();
    return { enabled: entries.some(entry => entry.name === "daily.enabled"), files, lastError };
  }

  async function run(now = new Date()) {
    const current = await status();
    if (!current.enabled) return current;
    const name = "daily-" + berlinDateKey(now) + ".json.gz";
    try {
      if (!current.files.includes(name)) {
        const { buffer } = await createBackup({ projectRoot, includeAllHistory: true, now });
        if (buffer.length > 100 * 1024 * 1024) throw new Error("Sicherung überschreitet das Restore-Limit von 100 MB.");
        await parseBackup(buffer);
        const destination = path.join(directory, name);
        await fs.writeFile(destination + ".tmp", buffer, { mode: 0o600 });
        await fs.rename(destination + ".tmp", destination);
      }
      const { files } = await status();
      for (const old of files.slice(7)) await fs.unlink(path.join(directory, old));
      lastError = null;
    } catch (error) {
      lastError = "Sicherung fehlgeschlagen. Dateigröße, Speicherplatz und Schreibrechte prüfen.";
      throw error;
    }
    return status();
  }

  return {
    status,
    exclusive,
    run: now => exclusive(() => run(now)),
    configure: enabled => exclusive(async () => {
      await fs.mkdir(directory, { recursive: true });
      if (enabled) {
        await fs.writeFile(marker, "enabled");
        return run().catch(() => status());
      }
      await fs.rm(marker, { force: true });
      lastError = null;
      return run();
    }),
    async download(name) {
      if (!(await status()).files.includes(name)) return null;
      return fs.readFile(path.join(directory, name));
    },
  };
}
