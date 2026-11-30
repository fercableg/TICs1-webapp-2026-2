// ============================================================================
// settings.js — Vista "Ajustes" (solo administrador). Monta el formulario
// compartido de configuración (settingsForm.js) sobre el contenedor estático
// #settings-form de settings.html. El guard de admin vive en app-shell.js.
// ============================================================================

import { renderSettingsForm } from './settingsForm.js';

export function init(root) {
  const mount = root.querySelector('#settings-form');
  const sf = renderSettingsForm();
  mount.replaceChildren(sf.node);
  return () => sf.cleanup();
}
