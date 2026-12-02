// ============================================================================
// positions.js — Vista "Posiciones": rotación recomendada (predictor de la
// siguiente postura a partir de una posición inicial), configuración del
// dispositivo (solo administrador) e historial de eventos de postura.
// ============================================================================

import { el } from '../core/dom.js';
import { getState, subscribe } from '../services/store.js';
import { POSTURES, ROTATION_SEQUENCE, nextPosture } from '../config.js';
import { fmtDateTime } from '../core/utils.js';
import { postureBadge, sourceBadge, emptyState } from './helpers.js';
import * as api from '../services/apiClient.js';
import { isAdmin } from '../services/auth.js';
import { renderSettingsForm } from './settingsForm.js';

// Módulo predictor: elige una posición inicial y muestra la siguiente en la
// rotación recomendada (derecho → boca arriba → izquierdo → …).
function renderPredictor(mount) {
  const select = el('select', {
    id: 'pos-initial',
    class: 'select',
    onchange: update,
  }, ...ROTATION_SEQUENCE.map((p) => el('option', { value: p, text: POSTURES[p] })));

  const next = el('span', { class: 'badge badge--posture badge--lg' });

  function update() {
    next.textContent = POSTURES[nextPosture(select.value)] || select.value;
  }

  // Precarga con la postura detectada en vivo si es una de las 3 de la rotación.
  const live = getState().lastReading?.posture;
  select.value = ROTATION_SEQUENCE.includes(live) ? live : 'supina';
  update();

  mount.replaceChildren(
    el('div', { class: 'predictor' },
      el('label', { class: 'predictor__field', for: 'pos-initial' },
        el('span', { class: 'position-status__label', text: 'Posición inicial' }),
        select),
      el('div', { class: 'predictor__next' },
        el('span', { class: 'position-status__label', text: 'Siguiente posición' }),
        next),
    ),
  );
}

export function init(root) {
  const tableBody = root.querySelector('#positions-body');
  const predictor = root.querySelector('#position-predictor');
  const settingsMount = root.querySelector('#settings-form');

  // Predictor de rotación (visible para todos).
  renderPredictor(predictor);

  // Configuración del dispositivo: solo administrador. Para clientes se oculta
  // la tarjeta completa (el guard por página ya no aplica al estar dentro de
  // Posiciones, así que el control de acceso se hace aquí).
  const user = getState().user;
  let sf = null;
  if (isAdmin(user)) {
    sf = renderSettingsForm();
    settingsMount.replaceChildren(sf.node);
  } else {
    root.querySelector('#positions-settings-card')?.setAttribute('hidden', '');
  }

  async function load() {
    const deviceId = getState().deviceId;
    tableBody.replaceChildren(el('tr', {}, el('td', { colspan: '3', text: 'Cargando…' })));
    if (!deviceId) {
      tableBody.replaceChildren(el('tr', {}, el('td', { colspan: '3' }, emptyState('No hay dispositivo seleccionado.'))));
      return;
    }
    try {
      const events = await api.listPositionEvents(deviceId);
      if (!events?.length) {
        tableBody.replaceChildren(el('tr', {}, el('td', { colspan: '3' }, emptyState('Sin registros de posición.'))));
        return;
      }
      tableBody.replaceChildren(
        ...events.map((e) =>
          el('tr', {},
            el('td', { class: 'mono', text: fmtDateTime(e.timestamp) }),
            el('td', {}, postureBadge(e.position)),
            el('td', {}, sourceBadge(e.source)))),
      );
    } catch (err) {
      tableBody.replaceChildren(el('tr', {}, el('td', { colspan: '3' }, emptyState(`Error al cargar: ${err.message}`))));
    }
  }

  // Refrescar cuando cambia el dispositivo seleccionado.
  const unsubscribe = subscribe((_state, patch) => {
    if ('deviceId' in patch) load();
  });
  load();

  return () => {
    unsubscribe();
    sf?.cleanup();
  };
}
