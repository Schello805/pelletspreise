import fs from "node:fs/promises";
import path from "node:path";
import webpush from "web-push";
import { getPaths } from "./store.js";

export function validSubscription(subscription) {
  try {
    if (typeof subscription?.endpoint !== "string" || typeof subscription.keys?.p256dh !== "string" ||
        typeof subscription.keys?.auth !== "string") return false;
    const url = new URL(subscription.endpoint);
    const allowed = ["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com"];
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      (allowed.includes(url.hostname) || url.hostname.endsWith(".notify.windows.com")) &&
      Buffer.from(subscription.keys.p256dh, "base64url").length === 65 &&
      Buffer.from(subscription.keys.auth, "base64url").length === 16;
  } catch {
    return false;
  }
}

export function createPushService(projectRoot) {
  const { dataDir } = getPaths({ projectRoot });
  const file = path.join(dataDir, "push.json");
  let queue = Promise.resolve();
  function update(action, readOnly = false) {
    const operation = queue.then(async () => {
      await fs.mkdir(dataDir, { recursive: true });
      let state;
      let created = false;
      try {
        state = JSON.parse(await fs.readFile(file, "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        state = { keys: webpush.generateVAPIDKeys(), devices: [] };
        created = true;
      }
      const result = action(state);
      if (readOnly && !created) return result;
      await fs.writeFile(file + ".tmp", JSON.stringify(state), { mode: 0o600 });
      await fs.rename(file + ".tmp", file);
      return result;
    });
    queue = operation.catch(() => {});
    return operation;
  }

  function send(keys, device, body) {
    const contact = process.env.CONTACT_EMAIL || process.env.ALERT_TO;
    const subject = contact ? "mailto:" + contact : "https://github.com/Schello805/pelletspreise";
    return webpush.sendNotification(device, JSON.stringify({ body }), {
      vapidDetails: { ...keys, subject }, TTL: 3600, timeout: 10000,
    });
  }

  function remove(endpoint) {
    return update(state => {
      state.devices = state.devices.filter(device => device.endpoint !== endpoint);
    });
  }

  return {
    status: endpoint => update(state => ({
      publicKey: state.keys.publicKey,
      active: state.devices.some(device => device.endpoint === endpoint),
    }), true),
    remove,
    async subscribe(device) {
      if (!validSubscription(device)) throw new Error("Dieser Push-Dienst wird nicht unterstützt.");
      const keys = await update(state => state.keys, true);
      await send(keys, device, "Push ist auf diesem Gerät eingerichtet.").catch(() => {
        throw new Error("Testnachricht fehlgeschlagen. Prüfe die Push-Berechtigung.");
      });
      await update(state => {
        state.devices = state.devices.filter(entry => entry.endpoint !== device.endpoint);
        state.devices.push({ endpoint: device.endpoint, keys: device.keys });
      });
    },
    async notify(body) {
      await queue;
      const state = await fs.readFile(file, "utf8").then(JSON.parse).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (!state?.devices.length) return false;
      const results = await Promise.allSettled(state.devices.map(async device => {
        try {
          await send(state.keys, device, body);
        } catch (error) {
          if ([404, 410].includes(error.statusCode)) await remove(device.endpoint);
          throw error;
        }
      }));
      if (results.every(result => result.status === "rejected")) throw new Error("Push-Versand fehlgeschlagen.");
      return true;
    },
  };
}
