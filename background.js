// Background service worker: owns all Gemini API calls and first-run key seeding.

const DEFAULT_MODEL = 'gemini-2.5-flash';

const LENGTH_INSTRUCTIONS = {
  brief: 'Write a brief summary in 2-3 sentences, one tight paragraph, capturing only the core point. No bullet points.',
  standard: 'Write a summary as 4-6 concise bullet points covering the key ideas, in the order they appear.',
  detailed: 'Write a thorough summary as 8-12 bullet points covering all major points, arguments, evidence, and conclusions.'
};

const SYSTEM_PROMPT = `You are Summy, a precise and neutral summarization assistant embedded in a browser extension.
Summarize only the content provided. Never invent facts, opinions, or details not present in the source.
Do not add a preamble like "Here is a summary" — respond with only the summary itself.
If the content looks like navigation clutter, an error page, or a paywall notice rather than an article, say so briefly instead of summarizing.
When writing bullet points, start each line with "- " and keep each point self-contained and specific (avoid vague filler like "the article discusses various topics").`;

chrome.runtime.onInstalled.addListener(async () => {
  // First-run convenience: seed the API key from a local-only file if present
  // and no key has been saved yet. This file is never committed to source control.
  try {
    const existing = await chrome.storage.local.get('geminiApiKey');
    if (existing.geminiApiKey) return;
    const res = await fetch(chrome.runtime.getURL('secrets.local.json'));
    if (!res.ok) return;
    const data = await res.json();
    if (data && typeof data.geminiApiKey === 'string' && data.geminiApiKey.trim()) {
      await chrome.storage.local.set({ geminiApiKey: data.geminiApiKey.trim() });
    }
  } catch (_) {
    // no seed file present — that's fine, user will enter a key in Options.
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'SUMMARIZE') {
    handleSummarize(message.payload).then(
      (result) => sendResponse({ ok: true, result }),
      (err) => sendResponse({ ok: false, error: err.message || String(err) })
    );
    return true; // keep the message channel open for the async response
  }
});

async function handleSummarize({ title, url, siteName, text, length, model }) {
  const { geminiApiKey } = await chrome.storage.local.get('geminiApiKey');
  if (!geminiApiKey) {
    const err = new Error('No Gemini API key set. Add one in Summy settings.');
    err.code = 'NO_API_KEY';
    throw err;
  }
  if (!text || text.trim().length < 40) {
    const err = new Error("Couldn't find enough readable content on this page.");
    err.code = 'NO_CONTENT';
    throw err;
  }

  const chosenModel = model || DEFAULT_MODEL;
  const lengthInstruction = LENGTH_INSTRUCTIONS[length] || LENGTH_INSTRUCTIONS.standard;

  const userPrompt = [
    `Page title: ${title || 'Untitled'}`,
    siteName ? `Source: ${siteName}` : null,
    '',
    'Content:',
    '"""',
    text,
    '"""',
    '',
    lengthInstruction
  ].filter(Boolean).join('\n');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;

  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 1536 }
  };

  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (networkErr) {
    const err = new Error('Network error reaching Gemini. Check your connection.');
    err.code = 'NETWORK';
    throw err;
  }

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const message = data?.error?.message || `Gemini request failed (${res.status}).`;
    const err = new Error(message);
    err.code = res.status === 400 && /API key/i.test(message) ? 'BAD_API_KEY' : 'API_ERROR';
    err.status = res.status;
    throw err;
  }

  const summaryText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
  const finishReason = data?.candidates?.[0]?.finishReason;

  if (!summaryText) {
    if (finishReason === 'SAFETY') {
      const err = new Error('Gemini declined to summarize this content.');
      err.code = 'SAFETY';
      throw err;
    }
    const err = new Error('Gemini returned an empty response. Try again.');
    err.code = 'EMPTY';
    throw err;
  }

  return { text: summaryText, model: chosenModel };
}
