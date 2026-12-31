// Property inspectors of the Antenna Rotator keys. The lists (stations, Drives, presets, rotators, and the fixed lists
// in Stream Deck's language) come from the plugin through sdpi-components data sources; this script shows the account,
// opens the token page and shows the rows the chosen Drive and the key's settings need. The token field saves to the
// global settings: the plugin reads it from there.
const { streamDeckClient, i18n } = SDPIComponents;
const t = (key) => i18n.getMessage(key) || key;

/** Why a list could not be read (from the plugin) → text. */
const ERRORS = { unauthorized: 'refused', forbidden: 'forbidden', not_found: 'notFound', rate_limited: 'rateLimited' };
let tokensPage;
/** The last account and error messages, drawn again when the language changes. */
let lastAccount;
let lastError;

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

function drawAccount(m) {
  if (m.state === 'ok') {
    const who = m.callsign ? `${m.name} (${m.callsign})` : m.name;
    line('account', t('ok').replace('{name}', who), 'ok');
  } else {
    // none, checking, refused, unreachable
    line('account', t(m.state), m.state === 'refused' || m.state === 'unreachable' ? 'error' : '');
  }
  show('create', m.state !== 'ok');
}

function drawError(m) {
  line('error', m ? t(ERRORS[m.reason] ?? 'unreachable') : '', 'error');
  show('error-item', Boolean(m)); // an empty row would still take space
}

streamDeckClient.sendToPropertyInspector.subscribe((ev) => {
  const m = ev.payload;
  if (!m || typeof m !== 'object') return;
  if (m.event === 'account') {
    lastAccount = m;
    lastError = undefined;
    tokensPage = m.tokensPage;
    drawAccount(m);
    drawError(undefined);
  } else if (m.event === 'error') {
    lastError = m;
    drawError(m);
  } else if (m.event === 'show') {
    // Rows the Drive or the key's settings need (bearing Other…, elevation, a second azimuth rotator, Go).
    for (const [id, visible] of Object.entries(m.rows ?? {})) show(id, visible);
  }
});

/** Texts outside component labels (sdpi-components translates only __MSG_key__ labels and placeholders). */
function fillTexts() {
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
}

/**
 * The inspector speaks Stream Deck's language, as the keys do. sdpi-components takes the web view's language, which
 * follows the computer's regional format: with a German Stream Deck and US formats, the texts would be English.
 */
async function followStreamDeckLanguage() {
  const { info } = await streamDeckClient.getConnectionInfo();
  const language = String(info?.application?.language ?? '');
  const code = language.startsWith('zh') ? language.replace('-', '_') : language.split(/[-_]/)[0];
  if (!code || code === i18n.language) return;
  i18n.language = code;
  // Components read a __MSG_key__ text when the attribute is set. Their change check only lets a text through after
  // an empty one (sdpi-components 4.0.1), so the attribute is removed and set again.
  for (const el of document.querySelectorAll('[label^="__MSG_"], [placeholder^="__MSG_"]')) {
    for (const name of ['label', 'placeholder']) {
      const value = el.getAttribute(name);
      if (!value?.startsWith('__MSG_')) continue;
      el.removeAttribute(name);
      el.setAttribute(name, value);
    }
  }
  fillTexts();
  if (lastAccount) drawAccount(lastAccount);
  if (lastError) drawError(lastError);
}

document.addEventListener('DOMContentLoaded', () => {
  fillTexts();
  void followStreamDeckLanguage();
  document.getElementById('create')?.addEventListener('click', () => {
    if (tokensPage) streamDeckClient.send('openUrl', { url: tokensPage });
  });
  document.getElementById('refresh')?.addEventListener('click', () => {
    streamDeckClient.send('sendToPlugin', { event: 'refresh' });
  });
});
