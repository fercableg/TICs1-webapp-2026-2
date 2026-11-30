// ============================================================================
// app-shell.js — Bootstrap compartido de toda la app (MPA). Corre en cada
// página HTML real: inicializa el tema, la UI (toasts + banner de red), la
// navbar y aplica el guard de autenticación antes de que `page.js` monte la
// vista concreta.
//
//   - Vistas públicas:        landing (index), login, registro.
//   - Vistas protegidas:      el resto (requieren sesión).
//
// La sesión (sessionStorage) y el dispositivo (localStorage) persisten entre
// páginas; aquí se restauran en el store y se arranca el poller si hay sesión.
// ============================================================================

import { $ } from './core/dom.js';
import { initTheme } from './services/theme.js';
import { initUI } from './core/ui.js';
import { renderNavbar } from './components/navbar.js';
import { getSession, isAdmin } from './services/auth.js';
import { setState } from './services/store.js';
import { startPoller } from './services/poller.js';

const PUBLIC_VIEWS = new Set(['landing', 'login', 'registro']);

// Vistas restringidas a administradores: si una cuenta cliente intenta entrar,
// se la redirige al panel (sin exponer la configuración del dispositivo).
const ADMIN_VIEWS = new Set(['settings']);

function currentView() {
  return document.body.dataset.view || 'landing';
}

function go(page) {
  location.replace(page);
}

initTheme();
initUI();

const view = currentView();
const session = getSession();
if (session) setState({ user: session });

// --- Guard de autenticación -------------------------------------------------
if (!session && !PUBLIC_VIEWS.has(view)) {
  go('login.html');
} else if (session && (view === 'login' || view === 'registro')) {
  go('dashboard.html');
} else if (session && ADMIN_VIEWS.has(view) && !isAdmin(session)) {
  go('dashboard.html');
} else {
  // Todas las vistas (incluida la landing) comparten la topbar (marca + tema +
  // acceso/perfil) y, con sesión, el sidebar izquierdo con la navegación por
  // vista. La navbar decide sola qué botones mostrar según haya o no sesión.
  renderNavbar($('#navbar-root'));

  // Los datos en vivo se re-hidratan en cada página protegida al cargar.
  if (session) startPoller();
}
