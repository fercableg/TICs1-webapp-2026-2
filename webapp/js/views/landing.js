// ============================================================================
// landing.js — Página pública de inicio. El contenido textual vive en
// index.html; aquí solo se inyectan las piezas dinámicas derivadas de SENSORS:
// los 6 puntos del hero animado y la lista de distribución de zonas. El tema y
// el acceso los gestiona la topbar (navbar.js), presente también en la landing.
// ============================================================================

import { el } from '../core/dom.js';
import { SENSORS } from '../config.js';

export function init(root) {
  // Animación del colchón: los 6 puntos de presión, cada uno con el color de
  // su zona (SENSORS[].color) para que el hero sea un mini-mapa de presión.
  const bed = root.querySelector('.hero-bed');
  if (bed) {
    bed.append(
      ...SENSORS.map((zone, i) =>
        el('span', {
          class: 'hero-dot',
          style: `left:${zone.x}%;top:${zone.y}%;--dot:${zone.color};animation-delay:${i * 0.35}s`,
          title: zone.name,
          'aria-hidden': 'true',
        })),
    );
  }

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
