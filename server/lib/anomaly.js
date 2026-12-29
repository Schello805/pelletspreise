import { getDailyHistory } from "./history.js";
import { berlinDateKey } from "./settings.js";

function median(values) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function assessPrice(result, rows, today) {
    if (!result?.ok) return result;
    const price = result.priceEurPerTon;
    if (!Number.isFinite(price) || price <= 0) return { ...result, ok: false, error: "Kein gültiger Tonnenpreis" };
    const previous = rows.filter(row => row.sourceId === result.sourceId && row.date < today && row.priceEurPerTon > 0);
    const windows = [30, 90, 365].map(days => {
      const values = previous.filter(row => Date.parse(today) - Date.parse(row.date) <= days * 86400000)
        .map(row => row.priceEurPerTon);
      return { days, count: values.length, mean: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
        low: values.length ? Math.min(...values) : null };
    });
    const baselineValues = previous.filter(row => Date.parse(today) - Date.parse(row.date) <= 45 * 86400000).map(row => row.priceEurPerTon);
    const baseline = median(baselineValues);
    const deviationPercent = baseline ? ((price - baseline) / baseline) * 100 : 0;
    if (baselineValues.length < 5 || Math.abs(deviationPercent) < 30) return { ...result, windows };
    return {
      ...result,
      ok: false,
      error: "Preis weicht mindestens 30 % vom üblichen Wert ab. Bitte Quelle prüfen.",
      anomaly: {
        type: deviationPercent < 0 ? "unusually_low" : "unusually_high",
        baselineEurPerTon: Math.round(baseline * 100) / 100,
        deviationPercent: Math.round(deviationPercent * 10) / 10,
        sampleSize: baselineValues.length,
      },
    };
}

export async function annotatePriceAnomalies({ projectRoot, results, query }) {
  const today = berlinDateKey();
  const rows = await getDailyHistory({ projectRoot, days: 367, filters: { referenceQuery: query } });
  return results.map(result => assessPrice(result, rows, today));
}
