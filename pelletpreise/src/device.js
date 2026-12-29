import { apiFetch } from "./api.js";

async function request(action, subscription) {
  return apiFetch("/api/push", { method: "POST", body: JSON.stringify({ action, subscription }) });
}

export async function setupPush() {
  const button = document.getElementById("devicePush");
  const hint = document.getElementById("pushHint");
  button.hidden = true;
  if (!window.isSecureContext) {
    hint.textContent = "Push benötigt HTTPS. Öffne die App über eine sichere Adresse.";
    return;
  }
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
    hint.textContent = "Push hier nicht verfügbar. Auf dem iPhone ab iOS 16.4 in Safari über Teilen zum Home-Bildschirm hinzufügen und von dort öffnen.";
    return;
  }
  try {
    await navigator.serviceWorker.register("/push-worker.js");
    const { pushManager } = await navigator.serviceWorker.ready;
    let subscription = await pushManager.getSubscription();
    let status = await request("status", subscription);
    function render() {
      button.hidden = false;
      button.textContent = status.active ? "Push ausschalten" : "Push aktivieren";
      hint.textContent = status.active ? "Alle Preisalarme auf diesem Gerät · auch nach dem Abmelden." :
        "Für alle Preisalarme. Beim Aktivieren erhältst du eine Testnachricht.";
    }
    render();
    button.onclick = async () => {
      button.disabled = true;
      try {
        if (status.active) {
          status = await request("remove", subscription);
          await subscription.unsubscribe();
          subscription = null;
        } else {
          if (await Notification.requestPermission() !== "granted") throw new Error("Bitte Mitteilungen für diese App in den Geräteeinstellungen erlauben.");
          if (subscription) await subscription.unsubscribe();
          const bytes = atob(status.publicKey.replaceAll("-", "+").replaceAll("_", "/"));
          const applicationServerKey = Uint8Array.from(bytes, character => character.charCodeAt(0));
          subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
          status = await request("subscribe", subscription);
        }
        render();
      } catch (error) {
        hint.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
  } catch {
    hint.textContent = "Push konnte nicht eingerichtet werden. Bitte Browserberechtigungen prüfen.";
  }
}

export async function dailyBackups(enabled) {
  const toggle = document.getElementById("dailyBackup");
  const list = document.getElementById("dailyFiles");
  const hint = document.getElementById("dailyBackupHint");
  toggle.disabled = true;
  try {
    const status = await apiFetch("/api/backup/daily", typeof enabled === "boolean" ?
      { method: "PUT", body: JSON.stringify({ enabled }) } : {});
    toggle.checked = status.enabled;
    hint.textContent = status.lastError || (status.enabled ? "Aktiv · die letzten sieben Sicherungen bleiben erhalten." : "Aus · vorhandene Sicherungen bleiben erhalten.");
    list.replaceChildren();
    for (const name of status.files) {
      const link = document.createElement("a");
      link.href = "/api/backup/daily?file=" + encodeURIComponent(name);
      link.textContent = name.slice(6, 16).split("-").reverse().join(".") + " ↓";
      link.download = name;
      link.className = "btn btn-sm btn-outline-light";
      list.append(link);
    }
  } catch (error) {
    if (typeof enabled === "boolean") toggle.checked = !enabled;
    hint.textContent = error.message;
  } finally {
    toggle.disabled = false;
  }
}
