function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const w = idx - lo;
  return sorted[lo] * (1 - w) + sorted[hi] * w;
}

function computeSeriesStats(values) {
  const v = values.filter((x) => typeof x === "number" && Number.isFinite(x)).slice().sort((a, b) => a - b);
  if (!v.length) return null;
  const min = v[0];
  const max = v[v.length - 1];
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  const median = percentile(v, 0.5);
  const p10 = percentile(v, 0.1);
  const p90 = percentile(v, 0.9);
  return { count: v.length, min, max, avg, median, p10, p90 };
}

function buildSeriesFromDailyRows(rows, { groupBy }) {
  const series = new Map();
  for (const r of rows || []) {
    const dealer = groupBy === "dealer" ? String(r.dealerName || "—") : "";
    const key = groupBy === "dealer" ? `${r.sourceId}|${dealer}` : String(r.sourceId);
    const label = groupBy === "dealer" ? `${r.sourceName || r.sourceId} — ${dealer}` : String(r.sourceName || r.sourceId);
    if (!series.has(key)) series.set(key, { key, label, items: [] });
    series.get(key).items.push(r);
  }
  const list = Array.from(series.values());
  list.sort((a, b) => a.label.localeCompare(b.label, "de"));
  for (const s of list) s.items.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return list;
}

const CHART_PALETTE = [
  "rgba(99, 230, 190, 0.92)",
  "rgba(77, 171, 247, 0.92)",
  "rgba(255, 212, 59, 0.92)",
  "rgba(255, 107, 107, 0.92)",
  "rgba(186, 104, 200, 0.92)",
];

function alignSeriesPoints(seriesList) {
  const dates = new Set();
  for (const s of seriesList) for (const p of s.points) dates.add(String(p.date));
  const axis = Array.from(dates.values()).sort((a, b) => a.localeCompare(b, "de"));
  const byKey = new Map();
  for (const s of seriesList) {
    const m = new Map(s.points.map((p) => [String(p.date), p.value]));
    byKey.set(
      s.key,
      axis.map((d) => (typeof m.get(d) === "number" && Number.isFinite(m.get(d)) ? m.get(d) : null)),
    );
  }
  return { axisDates: axis, valuesByKey: byKey };
}

function inspectChart(canvas, series, options, previous = []) {
  const { axisDates } = alignSeriesPoints(series);
  const readout = document.getElementById("chartReadout");
  const note = document.getElementById("chartNote");
  const zoomIn = document.getElementById("chartIn");
  const zoomOut = document.getElementById("chartOut");
  const reset = document.getElementById("chartReset");
  const comparing = document.getElementById("chartPrevious").checked;
  const formatDate = date => date.split("-").reverse().join(".");
  const earlier = new Map(previous.map(entry => [entry.key, new Map(entry.items.map(row => [row.date, row]))]));
  const lines = series.slice();
  if (comparing) {
    for (const entry of lines.slice()) {
      const points = [];
      for (const date of axisDates) {
        const prior = String(Number(date.slice(0, 4)) - 1) + date.slice(4);
        const value = earlier.get(entry.key)?.get(prior)?.[options.metric];
        if (Number.isFinite(value)) points.push({ date, value });
      }
      if (points.length) lines.push({ ...entry, key: Symbol(), label: entry.label + " (Vorjahr)", prior: true, points });
    }
  }
  let selected = -1;
  let length = axisDates.length;
  let start = 0;
  function redraw() {
    const dates = axisDates.slice(start, start + length);
    const visible = new Set(dates);
    const subset = lines.map(entry => ({ ...entry, points: entry.points.filter(point => visible.has(point.date)) }));
    zoomIn.disabled = length <= 2;
    zoomOut.disabled = length === axisDates.length;
    reset.hidden = zoomOut.disabled;
    note.textContent = comparing ? (subset.some(entry => entry.prior && entry.points.length)
      ? "Gestrichelt · Vorjahr am gleichen Kalendertag" : "Keine passenden Vorjahreswerte.") : "";
    readout.replaceChildren();
    const geometry = drawMultiLineChart(canvas, subset, { ...options, selectedIndex: selected - start });
    if (!geometry) {
      canvas.onclick = canvas.onkeydown = null;
      return;
    }
    if (selected < 0) readout.textContent = "Für Tagespreise ins Diagramm tippen.";
    else {
      const date = axisDates[selected];
      readout.textContent = formatDate(date);
      for (const entry of subset) {
        const point = entry.points.find(item => item.date === date);
        if (!Number.isFinite(point?.value)) continue;
        const line = document.createElement("div");
        line.style.color = entry.color;
        line.textContent = entry.label + " · " + point.value.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " + options.unitLabel;
        readout.append(line);
      }
    }
    canvas.onclick = event => {
      const rect = canvas.getBoundingClientRect();
      const fraction = ((event.clientX - rect.left) * geometry.width / rect.width - geometry.left) / geometry.innerWidth;
      selected = start + Math.round(Math.max(0, Math.min(1, fraction)) * (length - 1));
      redraw();
    };
    canvas.onkeydown = event => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      selected = selected < 0 ? start : Math.min(start + length - 1, Math.max(start, selected + (event.key === "ArrowRight" ? 1 : -1)));
      redraw();
    };
  }
  function zoom(size) {
    const center = selected < 0 ? start + length - 1 : selected;
    length = Math.min(axisDates.length, Math.max(2, size));
    start = Math.max(0, Math.min(axisDates.length - length, center - Math.floor(length / 2)));
    redraw();
  }
  zoomIn.onclick = () => zoom(Math.ceil(length / 2));
  zoomOut.onclick = () => zoom(length * 2);
  reset.onclick = () => zoom(axisDates.length);
  redraw();
}

function drawMultiLineChart(canvas, seriesList, { unitLabel = "", title = "", selectedIndex = -1 } = {}) {
  if (!canvas) return;
  const measuredWidth = canvas.getBoundingClientRect().width || canvas.parentElement?.clientWidth || 1200;
  const w = Math.max(280, Math.round(measuredWidth));
  const compact = w < 640;
  const h = compact ? 260 : 360;
  const pixelRatio = Math.min(2, Math.max(1, Number(window.devicePixelRatio || 1)));
  canvas.style.height = `${h}px`;
  const physicalWidth = Math.round(w * pixelRatio);
  const physicalHeight = Math.round(h * pixelRatio);
  if (canvas.width !== physicalWidth) canvas.width = physicalWidth;
  if (canvas.height !== physicalHeight) canvas.height = physicalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const allValues = [];
  for (const s of seriesList) {
    for (const p of s.points) if (typeof p.value === "number" && Number.isFinite(p.value)) allValues.push(p.value);
  }
  const vals = allValues;
  const minV = vals.length ? Math.min(...vals) : 0;
  const maxV = vals.length ? Math.max(...vals) : 1;
  const span = Math.max(1e-9, maxV - minV);
  const yMin = minV - span * 0.07;
  const yMax = maxV + span * 0.07;

  // Choose left padding based on label width so y-axis values never clip.
  ctx.font = "12px ui-sans-serif, system-ui";
  const fmt = (n) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }).format(n);
  const yMaxLabel = `${fmt(yMax)} ${unitLabel}`.trim();
  const yMinLabel = `${fmt(yMin)} ${unitLabel}`.trim();
  const labelW = Math.max(ctx.measureText(yMaxLabel).width, ctx.measureText(yMinLabel).width);

  const pad = { l: Math.max(compact ? 50 : 58, Math.ceil(labelW) + (compact ? 10 : 18)), r: compact ? 8 : 16, t: 18, b: compact ? 42 : 54 };
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;

  ctx.fillStyle = "rgba(255,255,255,0.02)";
  ctx.fillRect(pad.l, pad.t, innerW, innerH);

  const { axisDates, valuesByKey } = alignSeriesPoints(seriesList);
  const xOf = (i) => pad.l + (axisDates.length <= 1 ? innerW / 2 : (i / (axisDates.length - 1)) * innerW);
  const yOf = (v) => pad.t + (1 - (v - yMin) / (yMax - yMin)) * innerH;

  const showYear = (() => {
    const first = String(axisDates[0] || "");
    const last = String(axisDates[axisDates.length - 1] || "");
    const fy = first.slice(0, 4);
    const ly = last.slice(0, 4);
    return fy && ly && fy !== ly;
  })();

  const fmtAxisDate = (dateKey) => {
    const s = String(dateKey || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const yy = s.slice(2, 4);
    const mm = s.slice(5, 7);
    const dd = s.slice(8, 10);
    return showYear ? `${dd}.${mm}.${yy}` : `${dd}.${mm}`;
  };

  // grid
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) {
    const y = pad.t + (i / 4) * innerH;
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(pad.l + innerW, y);
    ctx.stroke();
  }

  // title + y labels
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(title, pad.l, 2);

  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillText(yMaxLabel, pad.l - 8, pad.t);
  ctx.fillText(yMinLabel, pad.l - 8, pad.t + innerH);

  // x-axis labels
  if (axisDates.length > 1) {
    ctx.fillStyle = "rgba(255,255,255,0.62)";
    ctx.font = "11px ui-sans-serif, system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const tickCount = Math.min(compact ? 4 : 6, axisDates.length);
    const step = Math.max(1, Math.ceil((axisDates.length - 1) / Math.max(1, tickCount - 1)));
    const indices = new Set();
    for (let i = 0; i < axisDates.length; i += step) indices.add(i);
    indices.add(0);
    indices.add(axisDates.length - 1);

    for (const i of Array.from(indices.values()).sort((a, b) => a - b)) {
      const x = xOf(i);
      const y0 = pad.t + innerH;
      ctx.strokeStyle = "rgba(255,255,255,0.10)";
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 + 4);
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.62)";
      ctx.fillText(fmtAxisDate(axisDates[i]), x, y0 + 8);
    }
  }

  const hasAny = vals.length > 0;
  if (!hasAny) {
    ctx.fillStyle = "rgba(255,255,255,0.62)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Keine Daten für diese Auswahl im Zeitraum.", pad.l + innerW / 2, pad.t + innerH / 2);
    return;
  }

  // Legend (top right)
  const legendMax = compact ? 0 : Math.min(seriesList.filter(entry => !entry.prior).length, 5);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = "12px ui-sans-serif, system-ui";
  const legendX = pad.l + innerW - 240;
  let legendY = pad.t + 6;
  for (let i = 0; i < legendMax; i += 1) {
    const s = seriesList[i];
    const color = s.color;
    const label = String(s.label || s.key || "").slice(0, 38);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(legendX, legendY + 7, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.72)";
    ctx.fillText(label, legendX + 10, legendY);
    legendY += 18;
  }

  // Lines
  for (let sIdx = 0; sIdx < seriesList.length; sIdx += 1) {
    const s = seriesList[sIdx];
    const values = valuesByKey.get(s.key) || [];
    const usableCount = values.filter((v) => typeof v === "number" && Number.isFinite(v)).length;
    if (usableCount < 1) continue;

    const color = s.color;
    ctx.setLineDash(s.prior ? [5, 5] : []);
    if (usableCount >= 2) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < values.length; i += 1) {
        const v = values[i];
        if (!Number.isFinite(v)) {
          started = false;
          continue;
        }
        const x = xOf(i);
        const y = yOf(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }

    // Points
    ctx.fillStyle = color;
    for (let i = 0; i < values.length; i += 1) {
      const v = values[i];
      if (!(typeof v === "number" && Number.isFinite(v))) continue;
      const x = xOf(i);
      const y = yOf(v);
      ctx.beginPath();
      ctx.arc(x, y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.setLineDash([]);
  if (selectedIndex >= 0) {
    ctx.strokeStyle = "#ffffff90";
    ctx.beginPath();
    ctx.moveTo(xOf(selectedIndex), pad.t);
    ctx.lineTo(xOf(selectedIndex), pad.t + innerH);
    ctx.stroke();
  }
  return { left: pad.l, innerWidth: innerW, width: w };
}

export function getDailyControls({ $ }) {
  const days = Number($("dailyDays").value || 365);
  const groupBy = String($("dailyGroupBy").value || "source");
  const onlyOrderable = Boolean($("dailyOnlyOrderable").checked);
  const metric = String($("dailyMetric").value || "priceEurPerTon");
  const search = String($("dailySeriesSearch").value || "").trim().toLowerCase();
  const postalCode = String($("historyPostalCode")?.value || "").trim();
  const product = String($("historyProduct")?.value || "").trim();
  const compareModeEl = document.getElementById("dailyCompareMode");
  const compareMode = compareModeEl ? Boolean(compareModeEl.checked) : true;
  const compareKeys = compareMode
    ? Array.from(document.querySelectorAll("#dailyCompareSeries input[type=checkbox]:checked")).map((el) => String(el.value))
    : [];
  return { days, groupBy, onlyOrderable, metric, search, postalCode, product, compareMode, compareKeys };
}

export function updateHistoryExportLinks({ $, state }) {
  const { days, groupBy, onlyOrderable, postalCode, product } = getDailyControls({ $ });
  const dailyParams = new URLSearchParams();
  dailyParams.set("mode", "daily");
  dailyParams.set("days", String(days));
  dailyParams.set("groupBy", groupBy === "dealer" ? "dealer" : "source");
  if (onlyOrderable) dailyParams.set("onlyOrderable", "1");
  if (postalCode) dailyParams.set("postalCode", postalCode);
  if (product) dailyParams.set("product", product);

  $("exportDailyCsv").href = `/api/history/export.csv?${dailyParams.toString()}`;
  $("exportDailyJson").href = `/api/history/export.json?${dailyParams.toString()}`;
  state._dailyExportParams = dailyParams.toString();
}

export async function refreshDailyHistory({ apiFetch, $, state, toast, renderDailyHistory }) {
  const { days, groupBy, onlyOrderable, postalCode, product } = getDailyControls({ $ });
  updateHistoryExportLinks({ $, state });
  const params = new URLSearchParams();
  const previous = $("chartPrevious").checked;
  const sequence = state.dailySequence = (state.dailySequence || 0) + 1;
  params.set("days", String(previous ? days + 367 : days));
  params.set("groupBy", groupBy === "dealer" ? "dealer" : "source");
  if (onlyOrderable) params.set("onlyOrderable", "1");
  if (postalCode) params.set("postalCode", postalCode);
  if (product) params.set("product", product);

  try {
    const data = await apiFetch(`/api/history/daily?${params.toString()}`);
    if (sequence !== state.dailySequence) return;
    const rows = Array.isArray(data.rows) ? data.rows : [];
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
    const cutoff = new Date(Date.parse(today) - (days - 1) * 86400000).toISOString().slice(0, 10);
    state.dailyRows = previous ? rows.filter(row => row.date >= cutoff) : rows;
    state.previousRows = previous ? rows : [];
    renderDailyHistory();
  } catch (e) {
    toast(e.message || "Fehler", { kind: "error" });
  }
}

export function renderDailyHistory({
  state,
  $,
  escapeHtml,
  escapeAttr,
  fmtDateKey,
  fmtMoney,
  fmtNumber,
  isSafeHttpUrl,
  linkHtml,
}) {
  const dailyBody = $("dailyHistoryBody");
  const select = $("dailySeriesSelect");
  const statsEl = $("dailyStats");
  const lastEl = $("dailyLastPoint");
  const canvas = $("historyChart");
  const compareHost = $("dailyCompareSeries");
  const compareHint = document.getElementById("dailyCompareHint");
  const dashboardHost = document.getElementById("dailyDashboardCards");

  const { groupBy, metric, search, compareMode, compareKeys, onlyOrderable, postalCode, product } = getDailyControls({ $ });
  const seriesList = buildSeriesFromDailyRows(state.dailyRows, { groupBy: groupBy === "dealer" ? "dealer" : "source" });
  const filtered = search ? seriesList.filter((s) => s.label.toLowerCase().includes(search)) : seriesList;
  const activeFilterLabels = [
    search ? "Suche" : "",
    onlyOrderable ? "nur bestellbar" : "",
    postalCode ? `PLZ ${postalCode}` : "",
    product ? "Produkt" : "",
  ].filter(Boolean);

  if (!filtered.length) {
    select.innerHTML = "";
    dailyBody.innerHTML = `<tr><td colspan="7" class="muted">Keine Tageswerte (noch keine Abrufe?)</td></tr>`;
    statsEl.textContent = "—";
    lastEl.textContent = "—";
    if (compareHost) compareHost.innerHTML = "";
    if (compareHint) compareHint.textContent = activeFilterLabels.length ? `Keine Quellen/Händler für aktuelle Filter: ${activeFilterLabels.join(", ")}.` : "Keine Quellen/Händler im gewählten Zeitraum.";
    if (dashboardHost) dashboardHost.innerHTML = `<div class="overview-card muted">Noch keine Tageswerte für diese Auswahl.</div>`;
    inspectChart(canvas, [], {});
    return;
  }

  const candidateKey = state.dailySeriesKey && filtered.some((s) => s.key === state.dailySeriesKey) ? state.dailySeriesKey : filtered[0].key;
  state.dailySeriesKey = candidateKey;

  select.innerHTML = filtered
    .map((s) => `<option value="${escapeAttr(s.key)}"${s.key === candidateKey ? " selected" : ""}>${escapeHtml(s.label)}</option>`)
    .join("");

  const selected = filtered.find((s) => s.key === candidateKey) || filtered[0];
  const unitLabel = metric === "totalEur" ? "€" : "€/t";
  const title = `${selected.label} · ${metric === "totalEur" ? "Gesamt" : "Preis"} (${unitLabel})`;

  // Compare series (chart only)
  const availableKeys = new Set(filtered.map((s) => s.key));
  const compareWasRendered = Boolean(compareHost?.querySelector('input[type="checkbox"]'));
  const cleaned = (compareMode ? compareKeys : [])
    .filter((k) => availableKeys.has(k));
  const fallback = filtered.map((s) => s.key);
  state.dailyCompareKeys = cleaned.length || compareWasRendered ? cleaned : fallback;

  if (compareHost) {
    if (!compareMode) {
      compareHost.style.display = "none";
      compareHost.innerHTML = "";
    } else {
      compareHost.style.display = "";
      compareHost.innerHTML = filtered
        .slice(0, 80)
        .map((s, idx) => {
          const checked = state.dailyCompareKeys.includes(s.key) ? " checked" : "";
          const dot = CHART_PALETTE[idx % CHART_PALETTE.length];
          return `<label class="compare-item" title="${escapeAttr(s.label)}">
            <span class="compare-dot" style="background:${escapeAttr(dot)}"></span>
            <input type="checkbox" value="${escapeAttr(s.key)}"${checked} />
            <span class="text-truncate">${escapeHtml(s.label)}</span>
          </label>`;
        })
        .join("");
    }
  }

  if (compareHint) {
    const base = `${filtered.length} von ${seriesList.length} Quellen/Händlern sichtbar.`;
    const filterText = activeFilterLabels.length ? ` Aktive Filter: ${activeFilterLabels.join(", ")}.` : "";
    const lowCountHint = filtered.length <= 1 ? " Für mehr Linien Filter lockern oder weitere Quellen mit Historienwerten abrufen." : "";
    compareHint.textContent = `${base}${filterText}${lowCountHint}`;
  }

  const chartSeries = compareMode
    ? state.dailyCompareKeys
        .map((k) => filtered.find((s) => s.key === k))
        .filter(Boolean)
    : [selected];

  const chartInput = chartSeries.map((s) => ({
    color: CHART_PALETTE[filtered.indexOf(s) % CHART_PALETTE.length],
    key: s.key,
    label: s.label,
    points: s.items.filter(row => Number.isFinite(row[metric])).map(row => ({ date: row.date, value: row[metric] })),
  }));
  inspectChart(canvas, chartInput, { metric, unitLabel, title: compareMode ? `Vergleich · ${metric === "totalEur" ? "Gesamt" : "Preis"} (${unitLabel})` : title },
    buildSeriesFromDailyRows(state.previousRows, { groupBy }));

  // Stats
  const statsFor = (s) => {
    const pts = s.items.map((r) => Number(r[metric]));
    return computeSeriesStats(pts);
  };

  if (dashboardHost) {
    const latestRows = filtered
      .map((s) => {
        const sorted = s.items.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
        return { series: s, row: sorted[0] || null };
      })
      .filter((x) => x.row && Number.isFinite(Number(x.row[metric])));
    const best = latestRows.slice().sort((a, b) => Number(a.row[metric]) - Number(b.row[metric]))[0] || null;
    const selectedSorted = selected.items.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const first = selectedSorted[0] || null;
    const last = selectedSorted[selectedSorted.length - 1] || null;
    const change =
      first && last && Number.isFinite(Number(first[metric])) && Number.isFinite(Number(last[metric]))
        ? Number(last[metric]) - Number(first[metric])
        : null;
    const alarmHint = filtered.some((s) => s.items.some((r) => r.kind === "offer" || r.orderUrl)) ? "Angebotsdaten vorhanden" : "Nur Markt-/Durchschnittswerte";
    dashboardHost.innerHTML = `
      <div class="overview-card overview-card-primary">
        <div class="overview-title">Aktuell bester Wert</div>
        <div class="overview-value">${best ? escapeHtml(`${fmtNumber(best.row[metric])} ${unitLabel}`) : "—"}</div>
        <div class="overview-meta">${best ? `${escapeHtml(best.series.label)}<br/>${escapeHtml(fmtDateKey(best.row.date))}` : "Keine Werte"}</div>
      </div>
      <div class="overview-card">
        <div class="overview-title">Ausgewählte Quelle/Händler</div>
        <div class="overview-value">${last ? escapeHtml(`${fmtNumber(last[metric])} ${unitLabel}`) : "—"}</div>
        <div class="overview-meta">${escapeHtml(selected.label)}${last ? `<br/>letzter Wert: ${escapeHtml(fmtDateKey(last.date))}` : ""}</div>
      </div>
      <div class="overview-card">
        <div class="overview-title">Trend im Zeitraum</div>
        <div class="overview-value">${change == null ? "—" : `${change > 0 ? "+" : ""}${escapeHtml(fmtNumber(change))} ${unitLabel}`}</div>
        <div class="overview-meta">${selected.items.length} Punkt(e) · ${escapeHtml(alarmHint)}</div>
      </div>
    `;
  }

  if (!compareMode || chartSeries.length <= 1) {
    const st = statsFor(selected);
    if (!st) {
      statsEl.innerHTML = "—";
    } else {
      const nf = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
      const ordered = selected.items
        .filter((row) => Number.isFinite(Number(row[metric])))
        .slice()
        .sort((a, b) => String(a.date).localeCompare(String(b.date)));
      const latest = ordered.at(-1);
      const previous = ordered.at(-2);
      const weekAgo = ordered.length > 7 ? ordered.at(-8) : null;
      const latestValue = Number(latest?.[metric]);
      const deltaPrevious = previous ? latestValue - Number(previous[metric]) : null;
      const deltaWeek = weekAgo ? latestValue - Number(weekAgo[metric]) : null;
      const isNewLow = Number.isFinite(latestValue) && latestValue <= st.min;
      const fmtDelta = (value) => (Number.isFinite(value) ? `${value > 0 ? "+" : ""}${nf.format(value)} ${unitLabel}` : "—");
      statsEl.innerHTML = `Punkte: <strong>${st.count}</strong><br/>
Min: <strong>${nf.format(st.min)} ${unitLabel}</strong> · Median: <strong>${nf.format(st.median)} ${unitLabel}</strong><br/>
Ø: <strong>${nf.format(st.avg)} ${unitLabel}</strong> · Max: <strong>${nf.format(st.max)} ${unitLabel}</strong><br/>
P10–P90: <strong>${nf.format(st.p10)}–${nf.format(st.p90)} ${unitLabel}</strong><br/>
Änderung: <strong>${fmtDelta(deltaPrevious)}</strong> zum letzten Wert · <strong>${fmtDelta(deltaWeek)}</strong> gegenüber vor 7 Messpunkten${isNewLow ? "<br/><strong>Neuer Tiefstwert im Zeitraum.</strong>" : ""}`;
    }
  } else {
    const nf = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
    statsEl.innerHTML = chartSeries
      .map((s, idx) => {
        const st = statsFor(s);
        if (!st) return null;
        const dot = CHART_PALETTE[idx % CHART_PALETTE.length];
        return `<div class="row" style="gap:10px; align-items:baseline; justify-content:space-between;">
          <span class="row" style="gap:8px; align-items:center;">
            <span class="compare-dot" style="background:${escapeAttr(dot)}"></span>
            <strong>${escapeHtml(String(s.label || s.key))}</strong>
          </span>
          <span class="muted">Ø ${escapeHtml(nf.format(st.avg))} ${escapeHtml(unitLabel)} · Min ${escapeHtml(nf.format(st.min))} · Max ${escapeHtml(nf.format(st.max))}</span>
        </div>`;
      })
      .filter(Boolean)
      .join("");
  }

  const lastCandidates = chartSeries
    .map((s) => s.items[s.items.length - 1])
    .filter(Boolean)
    .map((r) => ({ r, val: Number(r[metric]) }))
    .filter((x) => Number.isFinite(x.val));
  const bestLast = lastCandidates.length
    ? lastCandidates.slice().sort((a, b) => (metric === "totalEur" ? a.val - b.val : a.val - b.val))[0]
    : null;
  const last = bestLast ? bestLast.r : selected.items[selected.items.length - 1];
  if (last) {
    const val = Number(last[metric]);
    const valText = Number.isFinite(val) ? `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }).format(val)} ${unitLabel}` : "—";
    lastEl.innerHTML = `<strong>${fmtDateKey(last.date)}</strong><br/>
Wert: <strong>${escapeHtml(valText)}</strong><br/>
Quelle: ${escapeHtml(last.sourceName || last.sourceId || "—")}<br/>
Händler: ${escapeHtml(last.dealerName || "—")}`;
  } else lastEl.textContent = "—";

  const rows = selected.items.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const selectedExport = document.getElementById("exportSelectedDailyCsv");
  if (selectedExport) {
    const sample = selected.items[0] || {};
    const p = new URLSearchParams(state._dailyExportParams || "mode=daily");
    p.set("sourceId", String(sample.sourceId || ""));
    if (groupBy === "dealer" && sample.dealerName) p.set("dealerName", String(sample.dealerName));
    selectedExport.href = `/api/history/export.csv?${p.toString()}`;
    selectedExport.title = `CSV für ${selected.label}`;
  }
  dailyBody.innerHTML = rows
    .slice(0, 180)
    .map((r) => {
      const sourceCell = linkHtml(r.url, r.sourceName || r.sourceId || "—");
      const dealer = r.dealerName ? escapeHtml(String(r.dealerName)) : "—";
      const price = r.priceEurPerTon != null ? `${fmtNumber(r.priceEurPerTon)} €` : "—";
      const total = r.totalEur != null ? fmtMoney(r.totalEur) : "—";
      const delivery = r.deliveryBy ? escapeHtml(String(r.deliveryBy)) : "—";
      const order = r.orderUrl && isSafeHttpUrl(r.orderUrl) ? `<a class="source-link" href="${escapeAttr(r.orderUrl)}" target="_blank" rel="noopener noreferrer">Link</a>` : "—";
      return `<tr>
        <td class="muted" data-label="Datum">${escapeHtml(fmtDateKey(r.date))}</td>
        <td data-label="Quelle">${sourceCell}</td>
        <td data-label="Händler">${dealer}</td>
        <td class="right" data-label="Preis (€/t)">${escapeHtml(price)}</td>
        <td class="right" data-label="Gesamt (€)">${escapeHtml(total)}</td>
        <td class="muted" data-label="Lieferung bis">${delivery}</td>
        <td data-label="Bestellung">${order}</td>
      </tr>`;
    })
    .join("");
}
