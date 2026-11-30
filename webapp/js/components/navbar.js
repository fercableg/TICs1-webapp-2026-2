// ============================================================================
// navbar.js — Navegación persistente de la app, en dos piezas:
//   • Topbar fija (arriba): marca + tema + acciones. Sin sesión muestra
//     "Iniciar sesión"/"Registrarse"; con sesión muestra estado de conexión,
//     badge de perfil y "Salir".
//   • Sidebar fijo (izquierda, bajo la topbar): navegación vertical por vista
//     (Panel → Acerca de) con iconos SVG. Solo se monta con sesión.
// La landing (index.html) no monta navbar: su hero ya incluye los CTA y el tema.
// ============================================================================

import { CONFIG } from '../config.js';
import { el } from '../core/dom.js';
import { getState, setState, subscribe } from '../services/store.js';
import { currentTheme, toggleTheme } from '../services/theme.js';
import { logout, isAdmin } from '../services/auth.js';
import { timeAgo } from '../core/utils.js';
import * as poller from '../services/poller.js';
import { icon } from '../core/icons.js';

const DEVICE_KEY = 'afic.deviceId';

const LINKS = [
  { file: 'dashboard.html', label: 'Panel', icon: 'dashboard' },
  { file: 'monitoreo.html', label: 'Monitoreo', icon: 'activity' },
  { file: 'positions.html', label: 'Posiciones', icon: 'positions' },
  { file: 'alerts.html', label: 'Alertas', icon: 'bell' },
  { file: 'history.html', label: 'Historial', icon: 'clock' },
  { file: 'settings.html', label: 'Ajustes', icon: 'settings', adminOnly: true },
  { file: 'apis.html', label: 'APIs', icon: 'code' },
  { file: 'manual.html', label: 'Manual', icon: 'book' },
  { file: 'contact.html', label: 'Contacto', icon: 'mail' },
  { file: 'about.html', label: 'Acerca de', icon: 'info' },
];

function currentPage() {
  return location.pathname.split('/').pop() || 'index.html';
}

function buildBrand() {
  return el('a', { class: 'brand brand--link', href: 'index.html', title: 'Ir al inicio' },
    el('span', { class: 'brand__logo', 'aria-hidden': 'true', text: '🛏️' }),
    el('div', { class: 'brand__text' },
      el('strong', { text: CONFIG.APP_BRAND }),
      el('small', { text: CONFIG.APP_NAME })),
  );
}

// Interruptor de tema (claro/oscuro) con emoji indicador (☀️/🌙). Siempre
// visible en la topbar, de modo que el modo nocturno sea global.
function buildThemeToggle() {
  const themeIcon = el('span', { class: 'theme-control__icon', 'aria-hidden': 'true' });
  const input = el('input', {
    type: 'checkbox',
    class: 'theme-switch__input',
    'aria-label': 'Modo nocturno',
    onchange: () => {
      toggleTheme();
      sync();
    },
  });

  function sync() {
    const dark = currentTheme() === 'dark';
    input.checked = dark;
    themeIcon.textContent = dark ? '🌙' : '☀️';
  }

  const label = el('label', {
    class: 'theme-switch',
    title: 'Modo nocturno (tema oscuro)',
  }, input, el('span', { class: 'theme-switch__slider' }));

  sync();

  return el('span', { class: 'theme-control' }, label, themeIcon);
}

export function renderNavbar(container) {
  const brand = buildBrand();
  const themeSwitch = buildThemeToggle();

  // --- Sidebar (solo sesión): navegación vertical --------------------------
  const nav = el('nav', { class: 'sidebar__nav', id: 'nav-links', 'aria-label': 'Navegación principal' });

  const menuToggle = el('button', {
    class: 'menu-toggle',
    type: 'button',
    'aria-label': 'Abrir menú',
    'aria-expanded': 'false',
    'aria-controls': 'nav-links',
    text: '☰',
    onclick: () => {
      const open = sidebar.classList.toggle('open');
      menuToggle.setAttribute('aria-expanded', String(!!open));
    },
  });

  const sidebar = el('aside', { class: 'sidebar' }, nav);

  // --- Topbar: acciones sin sesión -----------------------------------------
  const loginBtn = el('a', { class: 'btn btn--ghost btn--sm', href: 'login.html', text: 'Iniciar sesión' });
  const registerBtn = el('a', { class: 'btn btn--primary btn--sm', href: 'registro.html', text: 'Registrarse' });
  const guestActions = el('div', { class: 'navbar__group' }, loginBtn, registerBtn);

  // --- Topbar: acciones con sesión -----------------------------------------
  const deviceSelect = el('select', {
    id: 'device-select',
    class: 'device-select',
    'aria-label': 'Dispositivo',
    onchange: onDeviceChange,
  });
  const deviceSelectWrap = el('div', { class: 'device-select-wrap' },
    el('label', { class: 'visually-hidden', for: 'device-select', text: 'Dispositivo' }), deviceSelect);

  const connDot = el('span', { class: 'conn-dot' });
  const connText = el('span', { class: 'conn-text', text: 'Conectando…' });
  const connStatus = el('div', { class: 'conn-status', id: 'conn-status' }, connDot, connText);

  const userBadge = el('a', { class: 'user-badge user-badge--link', id: 'user-badge', href: 'profile.html', title: 'Ver perfil' });
  const logoutBtn = el('button', {
    class: 'btn btn--ghost btn--sm',
    type: 'button',
    text: 'Salir',
    onclick: onLogout,
  });

  const sessionActions = el('div', { class: 'navbar__group' },
    ...(CONFIG.SHOW_DEVICE_SELECTOR ? [deviceSelectWrap] : []),
    connStatus,
    userBadge,
    logoutBtn,
  );

  const actions = el('div', { class: 'navbar__actions' }, themeSwitch, guestActions, sessionActions);

  const topbar = el('header', { class: 'topbar' },
    el('div', { class: 'topbar__inner' }, menuToggle, brand, actions),
  );

  container.replaceChildren(topbar, sidebar);
  document.body.classList.add('has-topbar');

  // --- Actualizaciones por estado -------------------------------------------
  let ticker = null;

  function renderLinks(user) {
    const links = LINKS.filter((l) => !l.adminOnly || isAdmin(user));
    nav.replaceChildren(
      ...links.map((l) =>
        el('a', {
          class: 'nav-link',
          href: l.file,
          'data-nav': '',
        }, icon(l.icon), el('span', { class: 'nav-link__label', text: l.label })),
      ),
    );
    updateActiveLink();
  }

  function renderBadge(user) {
    if (!user) {
      userBadge.replaceChildren();
      return;
    }
    const initials = (user.name || user.username || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    const avatar = user.photo
      ? el('img', { class: 'user-badge__avatar user-badge__avatar--img', src: user.photo, alt: '', width: '30', height: '30' })
      : el('span', { class: 'user-badge__avatar', text: initials });
    const subtitle = user.email || (isAdmin(user) ? 'Administrador' : 'Cliente / Cuidador');
    userBadge.replaceChildren(
      avatar,
      el('span', { class: 'user-badge__meta' },
        el('strong', { text: user.username }),
        el('small', { text: subtitle })),
    );
  }

  function renderDeviceOptions(devices, selected) {
    if (!CONFIG.SHOW_DEVICE_SELECTOR) return;
    const list = devices?.length ? devices : [];
    deviceSelect.replaceChildren(
      el('option', { value: '', text: 'Sin dispositivos', disabled: true, hidden: true, selected: true }),
      ...list.map((d) =>
        el('option', { value: d.id, text: `${d.name}${d.online ? '' : ' (desconectado)'}` })),
    );
    if (selected && list.some((d) => d.id === selected)) {
      deviceSelect.value = selected;
    }
  }

  function updateConn() {
    const st = getState();
    let cls = 'connecting';
    let text = 'Conectando…';
    if (st.connectionStatus === 'error') {
      cls = 'error';
      text = 'Sin conexión';
    } else if (st.lastReading) {
      const age = Date.now() - st.lastReading.ts;
      if (age > CONFIG.CONNECTION_STALE_MS) {
        cls = 'stale';
        text = `Desconectado · ${timeAgo(st.lastReading.ts)}`;
      } else {
        cls = 'online';
        text = `En línea · ${timeAgo(st.lastReading.ts)}`;
      }
    }
    connStatus.dataset.status = cls;
    connText.textContent = text;
  }

  function updateActiveLink() {
    const current = currentPage();
    nav.querySelectorAll('[data-nav]').forEach((a) => {
      a.classList.toggle('active', a.getAttribute('href') === current);
    });
  }

  function renderVisibility(user) {
    guestActions.hidden = !!user;
    sessionActions.hidden = !user;
    sidebar.hidden = !user;
    document.body.classList.toggle('has-sidebar', !!user);
  }

  function onStore(state, patch) {
    const user = state.user;
    renderVisibility(user);
    if (user) {
      if ('user' in patch) renderLinks(user);
      if ('user' in patch) renderBadge(user);
      if ('devices' in patch || 'deviceId' in patch) renderDeviceOptions(state.devices, state.deviceId);
      if ('devices' in patch && !state.deviceId && state.devices?.length) {
        // Primera carga: adoptar el primer dispositivo en línea (o el primero).
        const first = state.devices.find((d) => d.online) || state.devices[0];
        if (first) onDeviceChange({ target: { value: first.id } });
      }
    }
    updateConn();
  }

  function onDeviceChange(e) {
    const id = e.target.value;
    if (!id) return;
    setState({ deviceId: id, lastReading: null });
    try {
      localStorage.setItem(DEVICE_KEY, id);
    } catch {
      /* ignore */
    }
    poller.pollNow();
  }

  function onLogout() {
    logout();
    poller.stopPoller();
    setState({ user: null, devices: [], lastReading: null, alerts: [], connectionStatus: 'connecting' });
    location.href = 'index.html';
  }

  const unsubscribe = subscribe(onStore);
  ticker = setInterval(updateConn, 1000);

  // Pintado inicial.
  const st = getState();
  onStore(st, { user: st.user, devices: st.devices, deviceId: st.deviceId });
  updateConn();

  // Pre-seleccionar un dispositivo persistido una vez carguen los dispositivos.
  if (!st.deviceId) {
    try {
      const saved = localStorage.getItem(DEVICE_KEY);
      if (saved) setState({ deviceId: saved });
    } catch {
      /* ignore */
    }
  }

  return () => {
    unsubscribe();
    clearInterval(ticker);
  };
}
