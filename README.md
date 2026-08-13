# Summy — AI Page Summarizer

A Chrome extension that reads the current page — article or general web
content — and summarizes it with Google Gemini, in an Apple-styled popup.

![Manifest V3](https://img.shields.io/badge/Manifest-V3-5856F6) ![License](https://img.shields.io/badge/license-MIT-0A84FF)

## Features

- One click on any page → a Brief / Standard / Detailed summary
- Smart in-page content extraction (finds the article body, skips nav/ads/links)
- Copy or regenerate the summary instantly
- Frosted-glass, light/dark-aware UI with an iOS-style segmented control
- Your API key stays local — it's sent only to Google's Gemini API, never anywhere else

## Setup

### 1. Get a Gemini API key

Grab a free key from [Google AI Studio](https://aistudio.google.com/apikey).

### 2. (Optional) pre-seed your key

Copy `secrets.local.example.json` to `secrets.local.json` and paste your key in:

```json
{
  "geminiApiKey": "YOUR_GEMINI_API_KEY_HERE"
}
```

`secrets.local.json` is git-ignored and only read once, on install, to save you
a manual paste. If you skip this step, you'll just add the key from the
extension's Settings screen instead (see below) — either way works.

### 3. Load the extension in Chrome

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and select this project folder
4. Pin the "Summy" icon to your toolbar

### 4. Add your key (if you skipped step 2)

Click the gear icon in the popup to open **Settings**, paste your Gemini API
key, and hit **Save**. It's stored in `chrome.storage.local` on your machine.

## Using it

Click the toolbar icon on any article or page, pick a summary length (Brief /
Standard / Detailed), and click **Summarize Page**. Copy the result or
regenerate with a different length.

## Project structure

- `manifest.json` — extension manifest (MV3)
- `popup.html/css/js` — the toolbar popup UI and page-content extraction
- `options.html/css/js` — the settings page (API key, model, default length)
- `background.js` — service worker that calls the Gemini API
- `icons/` — extension icons
- `secrets.local.example.json` — template for the optional local key-seed file

## Privacy & security

- No content is read in the background — page extraction runs only when you
  click **Summarize** (`activeTab` + `scripting` permissions), and only on
  the active tab.
- Page text sent to Gemini is capped at ~18,000 characters.
- Your API key never leaves your machine except in direct HTTPS requests to
  `generativelanguage.googleapis.com`.
- If a Gemini key is ever accidentally exposed (e.g. committed to a public
  repo), revoke/rotate it immediately at
  [aistudio.google.com/apikey](https://aistudio.google.com/apikey).

## License

MIT
