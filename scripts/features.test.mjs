import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import webpush from "web-push";
import { backupSchedule } from "../server/lib/scheduledBackup.js";
import { parseBackup, restoreBackup } from "../server/lib/backup.js";
import { createPushService, validSubscription } from "../server/lib/push.js";

async function temporaryProject(context) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pellet-test-"));
  context.after(() => fs.rm(root, { force: true, recursive: true }));
  await fs.mkdir(path.join(root, "server/defaults"), { recursive: true });
  await fs.writeFile(path.join(root, "server/defaults/sources.json"), "[]");
  return root;
}

test("Tagesbackup, Neustart, Rotation und Wiederherstellung", async context => {
  const projectRoot = await temporaryProject(context);
  const schedule = backupSchedule(projectRoot);
  assert.equal((await schedule.run()).enabled, false);
  const first = await schedule.configure(true);
  assert.equal(first.files.length, 1);
  assert.deepEqual((await backupSchedule(projectRoot).run()).files, first.files);
  for (let day = 1; day <= 8; day++) await schedule.run(new Date(Date.now() + day * 86400000));
  const { files } = await schedule.status();
  assert.equal(files.length, 7);
  assert.ok(!files.includes(first.files[0]));
  assert.equal(await schedule.download("../settings.json"), null);
  const buffer = await schedule.download(files[0]);
  assert.equal((await parseBackup(buffer)).historyDays, null);
  await restoreBackup({ projectRoot, buffer });
  await schedule.configure(false);
  assert.deepEqual((await schedule.run()).files, files);
});

test("Push registrieren, versenden und veraltete Geräte entfernen", async context => {
  const root = await temporaryProject(context);
  const service = createPushService(root);
  const { publicKey } = await service.status();
  const device = { endpoint: "https://web.push.apple.com/test", keys: { p256dh: publicKey, auth: Buffer.alloc(16).toString("base64url") } };
  assert.equal(validSubscription({ ...device, endpoint: "https://example.org" }), false);
  const send = context.mock.method(webpush, "sendNotification", async () => {});
  await service.subscribe(device);
  assert.equal((await createPushService(root).status(device.endpoint)).active, true);
  assert.equal(await service.notify("Test"), true);
  assert.equal(send.mock.calls.length, 2);
  send.mock.mockImplementation(async () => { throw Object.assign(new Error("gone"), { statusCode: 410 }); });
  await assert.rejects(service.notify("Test"));
  assert.equal(await service.notify("Test"), false);
});
