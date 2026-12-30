// Property inspectors of the Antenna Rotator keys. The lists (stations, Drives, presets, rotators) come from the
// plugin through sdpi-components data sources; this script shows the account, opens the token page and shows the
// fields the chosen Drive offers. The token field saves to the global settings: the plugin reads it from there.
const { streamDeckClient, i18n } = SDPIComponents;
const t = (key) => i18n.getMessage(key) || key;

/** Why a list could not be read (from the plugin) → text. */
const ERRORS = { unauthorized: 'refused', forbidden: 'forbidden', not_found: 'notFound', rate_limited: 'rateLimited' };
let tokensPage;

function show(id, visible) {
  const el = document.getElementById(id);
  if (el) el.style.display = visible ? '' : 'none';
}

function line(id, text, tone) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text ?? '';
  el.dataset.tone = tone ?? '';
  show(id, Boolean(text));
}

streamDeckClient.sendToPropertyInspector.subscribe((ev) => {
  const m = ev.payload;
  if (!m || typeof m !== 'object') return;
  if (m.event === 'account') {
    tokensPage = m.tokensPage;
    if (m.state === 'ok') {
      const who = m.callsign ? `${m.name} (${m.callsign})` : m.name;
      line('account', t('ok').replace('{name}', who), 'ok');
    } else {
      // none, checking, refused, unreachable
      line('account', t(m.state), m.state === 'refused' || m.state === 'unreachable' ? 'error' : '');
    }
    line('error', '');
    show('create', m.state !== 'ok');
  } else if (m.event === 'error') {
    line('error', t(ERRORS[m.reason] ?? 'unreachable'), 'error');
  } else if (m.event === 'drive') {
    show('elevation-item', m.elevation);
    show('bearing-help', m.elevation);
    show('rotator-item', m.rotators > 1);
  }
});

document.addEventListener('DOMContentLoaded', () => {
  // Texts outside component labels (sdpi-components translates only __MSG_key__ labels and placeholders).
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  document.getElementById('create')?.addEventListener('click', () => {
    if (tokensPage) streamDeckClient.send('openUrl', { url: tokensPage });
  });
  document.getElementById('refresh')?.addEventListener('click', () => {
    streamDeckClient.send('sendToPlugin', { event: 'refresh' });
  });
});
