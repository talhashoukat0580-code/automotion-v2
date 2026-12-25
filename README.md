# Automotion v2 — AI Motion Graphics Studio

Full-stack **React 19 + TypeScript + Tailwind v4 + Express + `@google/genai`** app for generating editable animated SVG explainer scenes from a single prompt.

## Features
- **Prompt → Plan & Script (`POST /api/plan`)** — breaks any topic into 4–8s scenes with locked language (`roman`, `english`, or `urdu` RTL Nastaliq).
- **Custom Animated Scene Generator (`POST /api/generate-scene`)** — generates multi-layered animated SVGs driven deterministically by `window.__setTimeline(localTime, dur)`, strips embedded subtitles automatically, and keeps exact `viewBox` (`1080×1920`, `1080×1080`, `1920×1080`).
- **Live Editable Studio** — edit headlines, sub-labels, visual directions, narrations, durations, accent colors, and regenerate any single scene with Retry on errors.
- **Shared Subtitles Outside SVG** — word-highlighted captions with 72px safe-zone toggle.
- **Dual Mode** — uses **live Gemini AI** when `GEMINI_API_KEY` is set in `.env`, and falls back cleanly to the built-in deterministic procedural engine when no key is configured.
- **Exports** — Standalone animated `.HTML` player, `.SRT` subtitles, clean merged `.TXT` voice script, and editable `.JSON` backup.

## Quick Start
```bash
cp .env.example .env
# Add your GEMINI_API_KEY inside .env
npm install
npm run build
npm start
```
Server runs on `http://localhost:3000`.
