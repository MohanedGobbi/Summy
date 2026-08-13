const els = {
  apiKey: document.getElementById('apiKey'),
  toggleKeyVisibility: document.getElementById('toggleKeyVisibility'),
  modelSelect: document.getElementById('modelSelect'),
  segment: document.getElementById('lengthSegment'),
  segmentIndicator: document.getElementById('segmentIndicator'),
  saveBtn: document.getElementById('saveBtn'),
  savedToast: document.getElementById('savedToast')
};

let currentLength = 'standard';

function applySegmentUI(value, animate = true) {
  const buttons = [...els.segment.querySelectorAll('.segment')];
  const idx = Math.max(0, buttons.findIndex((b) => b.dataset.value === value));
  buttons.forEach((b, i) => b.setAttribute('aria-selected', String(i === idx)));
  if (!animate) els.segmentIndicator.style.transition = 'none';
  els.segmentIndicator.style.transform = `translateX(${idx * 100}%)`;
  if (!animate) {
    void els.segmentIndicator.offsetWidth;
    els.segmentIndicator.style.transition = '';
  }
}

els.segment.addEventListener('click', (e) => {
  const btn = e.target.closest('.segment');
  if (!btn) return;
  currentLength = btn.dataset.value;
  applySegmentUI(currentLength);
});

els.toggleKeyVisibility.addEventListener('click', () => {
  const showing = els.apiKey.type === 'text';
  els.apiKey.type = showing ? 'password' : 'text';
  els.toggleKeyVisibility.classList.toggle('active', !showing);
});

async function load() {
  const { geminiApiKey, summaryModel, summaryLength } = await chrome.storage.local.get([
    'geminiApiKey', 'summaryModel', 'summaryLength'
  ]);
  if (geminiApiKey) els.apiKey.value = geminiApiKey;
  els.modelSelect.value = summaryModel || 'gemini-2.5-flash';
  currentLength = summaryLength || 'standard';
  applySegmentUI(currentLength, false);
}

els.saveBtn.addEventListener('click', async () => {
  const geminiApiKey = els.apiKey.value.trim();
  const summaryModel = els.modelSelect.value;

  await chrome.storage.local.set({ geminiApiKey, summaryModel, summaryLength: currentLength });

  els.savedToast.classList.remove('hidden');
  requestAnimationFrame(() => els.savedToast.classList.add('show'));
  setTimeout(() => {
    els.savedToast.classList.remove('show');
    setTimeout(() => els.savedToast.classList.add('hidden'), 250);
  }, 1800);
});

load();
