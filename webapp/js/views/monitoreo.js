// ============================================================================
// monitoreo.js — Mapa de presión en tiempo real + gráfica en el tiempo de las
// 6 zonas FSR (p1..p6). El esqueleto (mapa y cards) vive en monitoreo.html;
// aquí se generan las celdas del mapa y las tarjetas por sensor (cada una con
// su <canvas>) desde SENSORS y se hidratan con el store.
// ============================================================================

import { el } from '../core/dom.js';
import { getState, subscribe } from '../services/store.js';
import { CONFIG, SENSORS, POSTURES } from '../config.js';
import { totalPressure, safeNum } from '../core/utils.js';
import { LineChart } from '../core/chart.js';
import { pressureColor, renderPressureSensorList } from './helpers.js';

export function init(root) {
  const emptyBanner = root.querySelector('#monitoreo-empty');
  const grid = root.querySelector('.sensor-grid');
  const bedMapBody = root.querySelector('#bed-map-body');
  const mapPostureLabel = root.querySelector('#map-posture-label');
  const sensorList = root.querySelector('#monitoreo-sensor-list');

  // --- Mapa de presión: 6 celdas posicionadas por SENSORS[].x/y (%) ----------
  const mapCells = {};
  for (const z of SENSORS) {
    const value = el('span', { class: 'bed-cell__value', text: '—' });
    const cell = el('div', {
      class: 'bed-cell',
      'data-map': '',
      style: `left:${z.x}%;top:${z.y}%`,
      title: z.name,
    },
      el('span', { class: 'bed-cell__key', text: z.key }),
      value);
    mapCells[z.key] = { cell, value };
    bedMapBody.appendChild(cell);
  }

  // Lista lateral: lectura + barra baja→alta por sensor.
  const sensorRows = renderPressureSensorList(sensorList, SENSORS);

  // --- Tarjetas por sensor: lectura actual + gráfica de su evolución reciente.
  const cards = {};
  for (const z of SENSORS) {
    const num = el('strong', { text: '—' });
    const canvas = el('canvas', { class: 'chart' });
    cards[z.key] = { num, chart: new LineChart(canvas, { height: 180 }) };
    grid.appendChild(el('div', { class: 'sensor-card' },
      el('div', { class: 'sensor-card__head' },
        el('span', { class: 'sensor-card__name', text: z.name }),
        el('code', { text: z.key })),
      num,
      canvas));
  }

  function refresh() {
    const st = getState();
    const r = st.lastReading;
    const total = r ? totalPressure(r) : 0;
    const threshold = st.settings?.empty_bed_min_weight ?? CONFIG.FIRMWARE.EMPTY_BED_MIN_WEIGHT;
    emptyBanner.hidden = !(r && total < threshold);

    // Mapa de presión: postura detectada + celdas coloreadas por valor.
    const bedEmpty = !r || total < threshold;
    mapPostureLabel.textContent = POSTURES[r?.posture] || r?.posture || '—';

    // Serie temporal compartida (oldest → newest) para las 6 gráficas. Las
    // etiquetas del eje X son marcas de tiempo (epoch ms) para que chart.js
    // posicione cada punto por su hora real dentro de la ventana de 5 minutos.
    const series = (st.recentReadings || []).slice().reverse();
    const labels = series.map((x) => x.ts);

    for (const z of SENSORS) {
      const { num, chart } = cards[z.key];
      const raw = r?.[z.key];
      const v = safeNum(raw, 0, CONFIG.FIRMWARE.ADC_MAX);
      num.textContent = v != null ? String(v) : '—';

      const cell = mapCells[z.key];
      cell.value.textContent = v != null ? String(v) : '—';
      cell.cell.style.backgroundColor = pressureColor(v ?? 0, CONFIG.FIRMWARE.ADC_MAX);
      cell.cell.classList.toggle('bed-cell--empty', bedEmpty);

      const row = sensorRows[z.key];
      row.value.textContent = v != null ? String(v) : '—';
      row.thumb.style.left = `${((v ?? 0) / CONFIG.FIRMWARE.ADC_MAX) * 100}%`;

      chart.setData({
        labels,
        min: -1,
        max: 4096,
        xWindowMs: CONFIG.CHART_WINDOW_MS,
        xTickSec: 30,
        series: [{
          name: z.name,
          color: z.color,
          fill: true,
          values: series.map((x) => safeNum(x[z.key], 0, CONFIG.FIRMWARE.ADC_MAX) ?? NaN),
        }],
      });
    }
  }

  const unsubscribe = subscribe(refresh);
  refresh();

  return () => {
    unsubscribe();
    for (const z of SENSORS) cards[z.key].chart.destroy();
  };
}
