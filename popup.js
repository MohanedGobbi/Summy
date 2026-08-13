// Runs in the popup. Orchestrates content extraction (in the page) and
// summarization (in the background service worker).

const MODEL_LABELS = {
  'gemini-2.5-flash': 'Gemini 2.5 Flash',
  'gemini-2.5-flash-lite': 'Gemini 2.5 Flash-Lite',
  'gemini-2.5-pro': 'Gemini 2.5 Pro',
  'gemini-2.0-flash': 'Gemini 2.0 Flash'
};
const DEFAULT_MODEL = 'gemini-2.5-flash';

const els = {
  favicon: document.getElementById('favicon'),
  pageTitle: document.getElementById('pageTitle'),
  pageDomain: document.getElementById('pageDomain'),
  settingsBtn: document.getElementById('settingsBtn'),
  segment: document.getElementById('lengthSegment'),
  segmentIndicator: document.getElementById('segmentIndicator'),
  idleState: document.getElementById('idleState'),
  loadingState: document.getElementById('loadingState'),
  resultState: document.getElementById('resultState'),
  errorState: document.getElementById('errorState'),
  unsupportedState: document.getElementById('unsupportedState'),
  summarizeBtn: document.getElementById('summarizeBtn'),
  idleHint: document.getElementById('idleHint'),
  loadingCaption: document.getElementById('loadingCaption'),
  summaryCard: document.getElementById('summaryCard'),
  copyBtn: document.getElementById('copyBtn'),
  regenBtn: document.getElementById('regenBtn'),
  retryBtn: document.getElementById('retryBtn'),
  errorMessage: document.getElementById('errorMessage'),
  openSettingsFromError: document.getElementById('openSettingsFromError'),
  modelLabel: document.getElementById('modelLabel'),
  pageCard: document.getElementById('pageCard')
};

const STATES = ['idleState', 'loadingState', 'resultState', 'errorState', 'unsupportedState'];

let activeTab = null;
let cachedExtraction = null;
let currentSummaryText = '';
let currentLength = 'standard';
let currentModel = DEFAULT_MODEL;
let isBusy = false;

function setState(name) {
  for (const s of STATES) {
    els[s].classList.toggle('hidden', s !== name);
  }
}

function isUnsupportedUrl(url) {
  if (!url) return true;
  return /^(chrome|edge|about|chrome-extension|devtools|view-source):/i.test(url) ||
    /^https:\/\/chrome\.google\.com\/webstore/i.test(url) ||
    /^https:\/\/chromewebstore\.google\.com/i.test(url);
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab;

  const { summaryLength, summaryModel } = await chrome.storage.local.get(['summaryLength', 'summaryModel']);
  currentLength = summaryLength || 'standard';
  currentModel = summaryModel || DEFAULT_MODEL;
  els.modelLabel.textContent = MODEL_LABELS[currentModel] || currentModel;
  applySegmentUI(currentLength, false);

  if (!tab || isUnsupportedUrl(tab.url)) {
    els.pageCard.classList.add('hidden');
    els.segment.classList.add('hidden');
    setState('unsupportedState');
    return;
  }

  els.pageTitle.textContent = tab.title || tab.url;
  els.pageDomain.textContent = safeHostname(tab.url);
  els.favicon.src = tab.favIconUrl || iconFallback();
  els.favicon.onerror = () => { els.favicon.src = iconFallback(); };

  const { geminiApiKey } = await chrome.storage.local.get('geminiApiKey');
  els.idleHint.textContent = geminiApiKey ? '' : 'Add your Gemini API key in Settings first.';

  setState('idleState');
}

function safeHostname(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function iconFallback() {
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="%23c7c7cc"/></svg>'
  );
}

function applySegmentUI(value, animate = true) {
  const buttons = [...els.segment.querySelectorAll('.segment')];
  const idx = Math.max(0, buttons.findIndex((b) => b.dataset.value === value));
  buttons.forEach((b, i) => b.setAttribute('aria-selected', String(i === idx)));
  const indicator = els.segmentIndicator;
  if (!animate) indicator.style.transition = 'none';
  indicator.style.transform = `translateX(${idx * 100}%)`;
  if (!animate) {
    // force reflow then restore transition
    void indicator.offsetWidth;
    indicator.style.transition = '';
  }
}

els.segment.addEventListener('click', async (e) => {
  const btn = e.target.closest('.segment');
  if (!btn || isBusy) return;
  const value = btn.dataset.value;
  if (value === currentLength) return;
  currentLength = value;
  applySegmentUI(value);
  await chrome.storage.local.set({ summaryLength: value });
  if (!els.resultState.classList.contains('hidden')) {
    runSummarize({ reuseExtraction: true });
  }
});

els.settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());
els.openSettingsFromError.addEventListener('click', () => chrome.runtime.openOptionsPage());

els.summarizeBtn.addEventListener('click', () => runSummarize({ reuseExtraction: false }));
els.retryBtn.addEventListener('click', () => runSummarize({ reuseExtraction: !!cachedExtraction }));
els.regenBtn.addEventListener('click', () => runSummarize({ reuseExtraction: true }));

els.copyBtn.addEventListener('click', async () => {
  if (!currentSummaryText) return;
  try {
    await navigator.clipboard.writeText(currentSummaryText);
    const span = els.copyBtn.querySelector('span');
    const original = span.textContent;
    span.textContent = 'Copied';
    setTimeout(() => { span.textContent = original; }, 1400);
  } catch (_) {
    // clipboard permission denied — silently ignore, non-critical
  }
});

// Self-contained function injected into the page via chrome.scripting.executeScript.
// Must not reference any outer closure variables.
function extractPageContent() {
  function textLen(el) { return (el.innerText || '').trim().length; }

  function scoreContainer(el) {
    const paragraphs = el.querySelectorAll('p');
    let score = 0;
    paragraphs.forEach((p) => {
      const len = (p.innerText || '').trim().length;
      if (len > 25) score += len;
    });
    const links = el.querySelectorAll('a');
    let linkTextLen = 0;
    links.forEach((a) => { linkTextLen += (a.innerText || '').trim().length; });
    const totalTextLen = textLen(el) || 1;
    const linkDensity = linkTextLen / totalTextLen;
    if (linkDensity > 0.5) score *= 0.3;
    return score;
  }

  function findBestContainer() {
    const preferred = document.querySelector('article, [role="main"], main');
    if (preferred && textLen(preferred) > 200) return preferred;

    const candidates = Array.from(document.querySelectorAll('div, section, article'));
    let best = null;
    let bestScore = 0;
    for (const el of candidates) {
      if (el.offsetParent === null && el !== document.body) continue;
      const score = scoreContainer(el);
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best || document.body;
  }

  function cleanText(raw) {
    return raw.replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
  }

  const container = findBestContainer();
  let text = cleanText(container.innerText || '');
  const MAX_CHARS = 18000;
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS);

  const ogTitle = document.querySelector('meta[property="og:title"]');
  const title = ((ogTitle && ogTitle.content) || document.title || '').trim();

  return {
    title,
    url: location.href,
    siteName: location.hostname.replace(/^www\./, ''),
    text
  };
}

async function runSummarize({ reuseExtraction }) {
  if (isBusy) return;
  isBusy = true;
  els.summarizeBtn.disabled = true;
  els.loadingCaption.textContent = reuseExtraction ? 'Summarizing…' : 'Reading the page…';
  setState('loadingState');

  try {
    if (!reuseExtraction || !cachedExtraction) {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: extractPageContent
      });
      cachedExtraction = injection?.result;
    }

    if (!cachedExtraction || !cachedExtraction.text) {
      throw Object.assign(new Error("Couldn't find readable content on this page."), { code: 'NO_CONTENT' });
    }

    els.loadingCaption.textContent = 'Summarizing…';

    const response = await chrome.runtime.sendMessage({
      type: 'SUMMARIZE',
      payload: {
        title: cachedExtraction.title,
        url: cachedExtraction.url,
        siteName: cachedExtraction.siteName,
        text: cachedExtraction.text,
        length: currentLength,
        model: currentModel
      }
    });

    if (!response || !response.ok) {
      const code = response?.error && response.error.code;
      throw Object.assign(new Error(response?.error || 'Something went wrong.'), { code });
    }

    renderSummary(response.result.text);
    setState('resultState');
  } catch (err) {
    renderError(err);
    setState('errorState');
  } finally {
    isBusy = false;
    els.summarizeBtn.disabled = false;
  }
}

function renderSummary(text) {
  currentSummaryText = text;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const isBulleted = lines.filter((l) => /^[-*]\s+/.test(l)).length >= Math.max(1, Math.floor(lines.length * 0.5));

  els.summaryCard.innerHTML = '';

  if (isBulleted) {
    const ul = document.createElement('ul');
    lines.forEach((line, i) => {
      const li = document.createElement('li');
      li.textContent = line.replace(/^[-*]\s+/, '');
      li.style.animationDelay = `${Math.min(i, 10) * 45}ms`;
      ul.appendChild(li);
    });
    els.summaryCard.appendChild(ul);
  } else {
    const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    (paragraphs.length ? paragraphs : [text]).forEach((para, i) => {
      const p = document.createElement('p');
      p.textContent = para;
      p.style.animationDelay = `${i * 60}ms`;
      els.summaryCard.appendChild(p);
    });
  }
}

function renderError(err) {
  const code = err?.code;
  const messages = {
    NO_API_KEY: "You haven't added a Gemini API key yet.",
    BAD_API_KEY: 'Your Gemini API key looks invalid.',
    NO_CONTENT: "Couldn't find enough readable content on this page.",
    NETWORK: "Couldn't reach Gemini. Check your connection.",
    SAFETY: 'Gemini declined to summarize this content.',
    EMPTY: 'Gemini returned an empty response — try again.'
  };
  els.errorMessage.textContent = messages[code] || err?.message || 'Something went wrong.';
  els.openSettingsFromError.classList.toggle('hidden', code !== 'NO_API_KEY' && code !== 'BAD_API_KEY');
}

init();
