// ============================================================================
// config.js — Application-level configuration and feature flags.
// The single source of truth for endpoints, defaults and firmware constants.
// ============================================================================

export const CONFIG = {
  // When `true`, every apiClient call resolves against the in-browser mock
  // generator (js/services/mockData.js) and no network is required.
  // Flip to `false` once the Supabase backend is provisioned.
  USE_MOCK_DATA: false,

  // Supabase REST endpoint — only consulted when USE_MOCK_DATA === false.
  API_BASE_URL: 'https://vjiqkeckqkejxmddqubx.supabase.co/rest/v1',
  SUPABASE_ANON_KEY: 'sb_publishable_VUAoX4rmJ2caeT2IJ-h2zg_E1O1a29i',

  // Runtime defaults.
  DEFAULT_DEVICE_ID: 'esp32-001',
  DEFAULT_POLL_INTERVAL_MS: 1000, // 1 s — datos lo antes posible.
  CONNECTION_STALE_MS: 30000,     // 30 s: tolera un envío que se retrase por
                                  // TLS/red sin marcar un falso "Desconectado".
  HISTORY_PAGE_SIZE: 500,
  CHART_WINDOW_MS: 300000,        // ventana del eje X en las gráficas (5 min).

  // Duración de la rotación en la DEMO (1 minuto). La tarjeta "Estado de
  // posición" del panel cuenta hacia atrás con este valor (no con el umbral
  // real de 2 h de FIRMWARE.REPOSITION_MIN), para poder ver el ciclo completo
  // de reposicionamiento en una demostración corta.
  DEMO_REPOSITION_MS: 60 * 1000,

  // UI — selector de dispositivo (colchón) en la barra superior. Con un único
  // dispositivo desplegado se oculta; actívalo cuando el proyecto escale a
  // varios colchones (el código del selector se conserva para ese caso).
  SHOW_DEVICE_SELECTOR: false,

  // Firmware thresholds documented in the project report (kept in sync with
  // the ESP32 sketch so the UI defaults match the hardware behaviour).
  FIRMWARE: {
    ADC_MAX: 4095,              // ESP32 12-bit ADC range.
    EMPTY_BED_MIN_WEIGHT: 300,  // UMBRAL_TOTAL: sum(p1..p6) below → empty bed.
    SIDE_DIFF_PCT: 15,          // DIF_LADO: min % difference to pick a side
                                //   (left = p2+p5, right = p3+p6).
    DELTA_TEMP_C: 1.5,          // DELTA_TEMP: °C change → pressure alert.
    CONFIRM_MIN: 10,            // T_CONFIRMAR: minutes to confirm a posture.
    ALERT_MIN: 120,             // T_ALERTA: minutes before stationary alert (2 h).
    TX_INTERVAL_S: 5,           // TX_INTERVAL: seconds between ESP32 uploads
                                //   (demo "tiempo real"; floor físico del DHT11 ~2 s).
    REPOSITION_MIN: 120,        // T_REPOSICION: minutes between recommended turns.
  },

  APP_BRAND: 'Bed sense',                    // nombre comercial (logo de la barra superior)
  APP_NAME: 'Monitoreo de Colchón Inteligente',
  APP_SHORT: 'Proyecto TICs 1',
  APP_VERSION: '0.2.0',
};

// Pressure sensor zones (Fase 2 distribution: 6 FSR406 over bony prominences).
// `key` maps to the readings fields p1..p6; `x`/`y` are the % position on the
// bed map (head at top, feet at bottom). Las coordenadas están alineadas con la
// silueta corporal del mapa (vista superior de una persona acostada): occipital
// en la cabeza, escápulas en los hombros, sacro en la espalda baja y talones en
// los pies. Mantener en sincronía con el sketch ESP32. La detección de lado
// compara izquierda (p2 + p5) vs derecha (p3 + p6).
export const SENSORS = [
  { key: 'p1', name: 'Occipital', x: 50, y: 7, color: '#2563eb' },
  { key: 'p2', name: 'Escápula izquierda', x: 33, y: 22, color: '#f59e0b' },
  { key: 'p3', name: 'Escápula derecha', x: 67, y: 22, color: '#06b6d4' },
  { key: 'p4', name: 'Sacro', x: 50, y: 46, color: '#ef4444' },
  { key: 'p5', name: 'Talón izquierdo', x: 39, y: 89, color: '#8b5cf6' },
  { key: 'p6', name: 'Talón derecho', x: 61, y: 89, color: '#10b981' },
];

export const SENSOR_KEYS = SENSORS.map((s) => s.key); // ['p1' .. 'p6']

// Human-facing posture catalogue (internal keys → Spanish labels).
// Nota: "boca abajo" (prono) se eliminó por ser poco habitual en el contexto
// de reposicionamiento; quedan las 3 posturas en cama + "fuera de cama".
export const POSTURES = {
  supina: 'Boca arriba',
  lateral_izq: 'Lado izquierdo',
  lateral_der: 'Lado derecho',
  fuera_cama: 'Fuera de cama',
};

// Secuencia de rotación recomendada para las 3 posturas en cama. Orden fijo:
// lado derecho → boca arriba → lado izquierdo → (vuelve al derecho). La usan el
// panel (próxima posición) y el módulo predictor de la vista Posiciones.
export const ROTATION_SEQUENCE = ['lateral_der', 'supina', 'lateral_izq'];

// Devuelve la siguiente postura en la rotación; si la posición no está en la
// secuencia (p. ej. "fuera_cama"), devuelve la primera.
export function nextPosture(position) {
  const i = ROTATION_SEQUENCE.indexOf(position);
  if (i < 0) return ROTATION_SEQUENCE[0];
  return ROTATION_SEQUENCE[(i + 1) % ROTATION_SEQUENCE.length];
}

// Event source labels.
export const SOURCES = {
  sensor: 'Automático',
  cuidador: 'Cuidador',
};

// Alert severity catalogue (keys match the backend enum).
export const SEVERITIES = {
  critical: { label: 'Crítica', order: 0 },
  warning: { label: 'Advertencia', order: 1 },
  info: { label: 'Informativa', order: 2 },
};
