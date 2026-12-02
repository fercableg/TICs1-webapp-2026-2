// ============================================================================
// landing.js — Página pública de inicio. El contenido textual vive en
// index.html; aquí solo se inyectan las piezas dinámicas derivadas de SENSORS:
// los 6 puntos del hero animado y la lista de distribución de zonas. El tema y
// el acceso los gestiona la topbar (navbar.js), presente también en la landing.
// ============================================================================

import { el } from '../core/dom.js';
import { SENSORS, CONFIG, POSTURES } from '../config.js';
import { getSession } from '../services/auth.js';
import { pressureColor } from './helpers.js';

// Distribución representativa (boca arriba) para ilustrar el mapa de presión
// en el hero. Es estática: la landing no consulta datos en vivo.
const DEMO_PRESSURES = {
  p1: 760,   // occipital
  p2: 1180,  // escápula izquierda
  p3: 1210,  // escápula derecha
  p4: 1960,  // sacro
  p5: 880,   // talón izquierdo
  p6: 910,   // talón derecho
};

export function init(root) {
  // Con sesión iniciada, los CTA de acceso del hero (Iniciar sesión /
  // Registrarse) no tienen sentido: se ocultan y queda solo el enlace a
  // "Ver cómo funciona" junto al resto de la landing.
  const session = getSession();
  root.querySelectorAll('[data-auth-cta]').forEach((a) => {
    a.hidden = !!session;
  });

  // Mapa de presión del hero: 6 celdas posicionadas por SENSORS[].x/y (%),
  // coloreadas con una distribución de ejemplo para ilustrar el concepto.
  const bed = root.querySelector('#landing-bed-map-body');
  if (bed) {
    for (const z of SENSORS) {
      const v = DEMO_PRESSURES[z.key] ?? 0;
      bed.appendChild(el('div', {
        class: 'bed-cell',
        'data-map': '',
        style: `left:${z.x}%;top:${z.y}%;background-color:${pressureColor(v, CONFIG.FIRMWARE.ADC_MAX)}`,
        title: z.name,
      },
        el('span', { class: 'bed-cell__key', text: z.key }),
        el('span', { class: 'bed-cell__value', text: String(v) })));
    }
  }

  // Postura de ejemplo del mapa.
  const posture = root.querySelector('#landing-map-posture');
  if (posture) posture.textContent = POSTURES.supina;

  // Lista de distribución de sensores.
  const list = root.querySelector('#sensor-list');
  if (list) {
    list.replaceChildren(
      ...SENSORS.map((zone) =>
        el('li', {}, el('strong', { text: zone.name }), ` (${zone.key})`)),
    );
  }

  return () => {};
}
