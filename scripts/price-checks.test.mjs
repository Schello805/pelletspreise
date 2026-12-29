import assert from "node:assert/strict";
import test from "node:test";
import { assessPrice } from "../server/lib/anomaly.js";
import { evaluateAlerts } from "../server/lib/alerts.js";

const rows = Array.from({ length: 5 }, (_, index) => ({
  date: `2026-09-0${index + 1}`, priceEurPerTon: 400, sourceId: "shop",
}));

for (const [title, price, mode, limit, expected, history = rows, cached = false] of [
  ["Prozentgrenze erreicht", 380, "drop", 5, 1],
  ["Prozentgrenze verfehlt", 381, "drop", 5, 0],
  ["Neues Tief", 370, "low", 1, 1],
  ["Gleicher Preis", 400, "low", 1, 0],
  ["Zu wenige Tage", 370, "low", 1, 0, rows.slice(1)],
  ["Untergrenze", 370, "below", 390, 1],
  ["Obergrenze", 410, "above", 405, 1],
  ["Ausreißer nach unten", 280, "below", 390, 0],
  ["Ausreißer nach oben", 520, "above", 420, 0],
  ["Gespeicherter Preis", 380, "below", 390, 0, rows, true],
]) {
  test(title, () => {
    const item = assessPrice({ ok: true, sourceId: "shop", priceEurPerTon: price, cached }, history, "2026-09-10");
    const rule = { sourceId: "shop", id: "test", thresholdEurPerTon: limit, direction: mode, mode };
    const result = evaluateAlerts({ alerts: { rules: [rule] }, items: [item] });
    assert.equal(result.triggers.length, expected);
  });
}
