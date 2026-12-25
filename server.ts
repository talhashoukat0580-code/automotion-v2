import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const API_KEY = process.env.GEMINI_API_KEY?.trim() || '';
const ai = API_KEY ? new GoogleGenAI({ apiKey: API_KEY }) : null;

const app = express();
app.use(express.json({ limit: '10mb' }));

// =========================================================================
// HELPERS: DIMENSIONS, SVG SANITIZER, SUBTITLE STRIPPER
// =========================================================================
export type AspectRatio = '9:16' | '16:9' | '1:1';
export type LanguageLock = 'english' | 'roman' | 'urdu';

function getDims(ratio: string): { w: number; h: number; ratio: AspectRatio } {
  if (ratio === '16:9') return { w: 1920, h: 1080, ratio: '16:9' };
  if (ratio === '1:1') return { w: 1080, h: 1080, ratio: '1:1' };
  return { w: 1080, h: 1920, ratio: '9:16' };
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripSvgSubtitles(svg: string, h: number): string {
  let out = svg;
  // Remove subtitle/caption/lower-third groups
  out = out.replace(/<g[^>]*id=["'][^"']*(subtitle|caption|lower-third|lowerthird)[^"']*["'][^>]*>[\s\S]*?<\/g>/gi, '');
  // Remove <text> placed deep inside the bottom subtitle band (> 86% of frame height)
  const bandY = Math.round(h * 0.86);
  out = out.replace(/<text\b([^>]*)>[\s\S]*?<\/text>/gi, (full, attrs: string) => {
    const ym = attrs.match(/\by=["']([\d.]+)["']/i);
    if (ym && parseFloat(ym[1]) >= bandY) return '';
    return full;
  });
  return out;
}

function enforceSvgBounds(rawSvg: string, ratio: string): string {
  const { w, h } = getDims(ratio);
  let svg = rawSvg.trim();
  const m = svg.match(/<svg[\s\S]*<\/svg>/i);
  if (m) svg = m[0];
  if (!svg.toLowerCase().includes('xmlns=')) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  svg = svg.replace(/\bviewBox=["'][^"']*["']/i, `viewBox="0 0 ${w} ${h}"`);
  if (!/\bviewBox=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, `<svg viewBox="0 0 ${w} ${h}"`);
  }
  if (/\bpreserveAspectRatio=/i.test(svg)) {
    svg = svg.replace(/\bpreserveAspectRatio=["'][^"']*["']/i, 'preserveAspectRatio="xMidYMid meet"');
  } else {
    svg = svg.replace(/<svg\b/i, '<svg preserveAspectRatio="xMidYMid meet"');
  }
  return stripSvgSubtitles(svg, h);
}

function extractJson<T>(text: string): T {
  const cleaned = text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  return JSON.parse(cleaned) as T;
}

// =========================================================================
// LOCAL PROCEDURAL SCENE GENERATOR (WHEN GEMINI_API_KEY IS NOT SET)
// =========================================================================
function buildLocalSceneSvg(scene: any, ratio: string): { svg: string; timelineJs: string; source: string } {
  const { w, h } = getDims(ratio);
  const cx = Math.round(w / 2);
  const cy = Math.round(h * 0.48);
  const accent = scene.accentColor || '#A8F03C';
  const headline = escapeXml(scene.headline || scene.title || 'KEY INSIGHT');
  const sub = escapeXml(scene.subLabel || scene.visualBeat || 'EXPLAINER BEAT');
  const tag = escapeXml(scene.badge || 'SCENE ' + (scene.index + 1));
  const style = scene.visualStyle || 'blueprint';
  const isUrdu = scene.language === 'urdu';
  const fontFam = isUrdu ? 'Noto Nastaliq Urdu, Georgia, serif' : 'Inter, system-ui, sans-serif';
  const dirAttr = isUrdu ? 'direction="rtl"' : '';

  const paletteMap: Record<string, { bg1: string; bg2: string; grid: string; card: string; stroke: string; txt: string }> = {
    infographic: { bg1: '#FCFBF5', bg2: '#F4E59F', grid: 'rgba(20,24,18,0.06)', card: '#FFFFFF', stroke: '#141712', txt: '#10120E' },
    blueprint:   { bg1: '#1C6CD6', bg2: '#0D357A', grid: 'rgba(255,255,255,0.14)', card: '#114494', stroke: '#7FD1FF', txt: '#FFFFFF' },
    mechanism:   { bg1: '#1F2428', bg2: '#0F1316', grid: 'rgba(155,240,142,0.08)', card: '#1A2024', stroke: accent, txt: '#FFFFFF' },
    story:       { bg1: '#7DC0F2', bg2: '#9AC668', grid: 'rgba(255,255,255,0.12)', card: '#FFFFFF', stroke: '#141712', txt: '#141712' },
    comparison:  { bg1: '#0B120C', bg2: '#162418', grid: 'rgba(168,240,60,0.08)', card: '#161F17', stroke: accent, txt: '#FFFFFF' },
  };
  const pal = paletteMap[style] || paletteMap.comparison;

  // Grid lines
  const gridLines: string[] = [];
  const step = 72;
  for (let x = step; x < w; x += step) {
    gridLines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${h}" stroke="${pal.grid}" stroke-width="1.5"/>`);
  }
  for (let y = step; y < h; y += step) {
    gridLines.push(`<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="${pal.grid}" stroke-width="1.5"/>`);
  }

  // Orbit nodes for rich motion graphics feel
  const nodes = Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2;
    const r = Math.min(w, h) * 0.28;
    const nx = Math.round(cx + Math.cos(a) * r);
    const ny = Math.round(cy + Math.sin(a) * r * 0.72);
    return `<g class="orbit-node" data-idx="${i}" transform="translate(${nx} ${ny})">
      <circle r="28" fill="${pal.card}" stroke="${accent}" stroke-width="4"/>
      <circle r="10" fill="${accent}"/>
    </g>`;
  }).join('\n');

  const bars = [0.86, 0.62, 0.94, 0.48].map((pct, i) => {
    const bw = Math.round((w - 280) / 4) - 18;
    const bx = 140 + i * (bw + 24);
    const maxH = Math.round(Math.min(h * 0.22, 300));
    const baseY = Math.round(cy + maxH * 0.65);
    const bh = Math.round(maxH * pct);
    return `<g class="stat-bar" data-idx="${i}" data-target-h="${bh}" data-base-y="${baseY}">
      <rect x="${bx}" y="${baseY - maxH}" width="${bw}" height="${maxH}" rx="18" fill="${pal.grid}"/>
      <rect class="bar-fill" x="${bx}" y="${baseY}" width="${bw}" height="0" rx="18" fill="${i % 2 === 0 ? accent : pal.stroke}"/>
    </g>`;
  }).join('\n');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${pal.bg1}"/>
      <stop offset="100%" stop-color="${pal.bg2}"/>
    </linearGradient>
    <filter id="glow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="14" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>

  <rect width="${w}" height="${h}" fill="url(#bgGrad)"/>
  <g id="layer-grid">${gridLines.join('')}</g>

  <g id="layer-ambient" opacity="0.28">
    <circle id="ring-outer" cx="${cx}" cy="${cy}" r="${Math.round(Math.min(w, h) * 0.34)}" fill="none" stroke="${accent}" stroke-width="3" stroke-dasharray="18 14"/>
    <circle id="ring-inner" cx="${cx}" cy="${cy}" r="${Math.round(Math.min(w, h) * 0.22)}" fill="none" stroke="${pal.txt}" stroke-width="2" opacity="0.5"/>
  </g>

  <g id="layer-hero">
    <rect id="hero-card" x="96" y="${Math.round(h * 0.24)}" width="${w - 192}" height="${Math.round(h * 0.48)}" rx="42" fill="${pal.card}" fill-opacity="0.22" stroke="${accent}" stroke-opacity="0.45" stroke-width="3"/>
    <g id="orbit-group">${nodes}</g>
    <g id="center-core" transform="translate(${cx} ${cy - 40})">
      <circle r="92" fill="${accent}" fill-opacity="0.16" filter="url(#glow)"/>
      <circle id="core-pulse" r="64" fill="${accent}"/>
      <polygon points="-18,-28 28,0 -18,28" fill="#0B120C"/>
    </g>
    <g id="bars-group" opacity="0.92">${bars}</g>
  </g>

  <g id="layer-typography" ${dirAttr}>
    <g id="badge-pill" transform="translate(${cx} ${Math.round(h * 0.14)})">
      <rect x="-150" y="-32" width="300" height="64" rx="32" fill="${accent}"/>
      <text x="0" y="10" text-anchor="middle" font-family="${fontFam}" font-size="28" font-weight="800" fill="#0B120C">${tag}</text>
    </g>
    <text id="main-headline" x="${cx}" y="${Math.round(h * 0.22)}" text-anchor="middle" font-family="${fontFam}" font-size="${w < 1200 ? 64 : 76}" font-weight="900" fill="${pal.txt}">${headline}</text>
    <text id="sub-label" x="${cx}" y="${Math.round(h * 0.77)}" text-anchor="middle" font-family="${fontFam}" font-size="34" font-weight="700" fill="${accent}">${sub}</text>
  </g>
</svg>`;

  const timelineJs = `
window.__setTimeline = function(t, dur) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const easeOut = x => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
  const easeBack = x => { x = clamp(x, 0, 1); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

  const p = clamp(t / Math.max(0.1, dur), 0, 1);
  const hero = document.getElementById('layer-hero');
  if (hero) {
    const sc = 0.94 + 0.06 * easeBack(t / 0.85) + Math.sin(t * 1.4) * 0.012;
    hero.setAttribute('transform', 'translate(${cx} ${cy}) scale(' + sc.toFixed(4) + ') translate(-${cx} -${cy})');
  }

  const rOut = document.getElementById('ring-outer');
  if (rOut) rOut.setAttribute('transform', 'rotate(' + (t * 18).toFixed(2) + ' ${cx} ${cy})');

  const rIn = document.getElementById('ring-inner');
  if (rIn) rIn.setAttribute('transform', 'rotate(' + (-t * 28).toFixed(2) + ' ${cx} ${cy})');

  const core = document.getElementById('core-pulse');
  if (core) core.setAttribute('r', (62 + Math.sin(t * 4.2) * 6).toFixed(2));

  document.querySelectorAll('.orbit-node').forEach(el => {
    const i = Number(el.getAttribute('data-idx') || 0);
    const a = (i / 6) * Math.PI * 2 + t * 0.7;
    const rad = ${Math.round(Math.min(w, h) * 0.28)};
    const nx = ${cx} + Math.cos(a) * rad;
    const ny = ${cy} + Math.sin(a) * rad * 0.72;
    const s = easeBack((t - i * 0.1) / 0.55);
    el.setAttribute('transform', 'translate(' + nx.toFixed(1) + ' ' + ny.toFixed(1) + ') scale(' + s.toFixed(3) + ')');
  });

  document.querySelectorAll('.stat-bar').forEach(el => {
    const i = Number(el.getAttribute('data-idx') || 0);
    const targetH = Number(el.getAttribute('data-target-h') || 100);
    const baseY = Number(el.getAttribute('data-base-y') || 900);
    const grow = easeOut((t - 0.35 - i * 0.14) / 0.9);
    const hNow = targetH * grow;
    const rect = el.querySelector('.bar-fill');
    if (rect) {
      rect.setAttribute('y', (baseY - hNow).toFixed(1));
      rect.setAttribute('height', Math.max(0, hNow).toFixed(1));
    }
  });

  const head = document.getElementById('main-headline');
  if (head) {
    const o = easeOut(t / 0.5);
    head.setAttribute('opacity', o.toFixed(3));
  }
  const sub = document.getElementById('sub-label');
  if (sub) {
    sub.setAttribute('opacity', easeOut((t - 0.35) / 0.55).toFixed(3));
  }
  const grid = document.getElementById('layer-grid');
  if (grid) {
    grid.setAttribute('transform', 'translate(' + ((p * 28) % 72).toFixed(1) + ' 0)');
  }
};
`;

  return { svg: enforceSvgBounds(svg, ratio), timelineJs, source: 'local-procedural' };
}

// =========================================================================
// API ROUTES (ALL RETURN JSON)
// =========================================================================
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(ai),
    model: MODEL,
    mode: ai ? 'gemini-live' : 'local-procedural',
  });
});

// POST /api/plan — Creates structured scenes (4–8s each) from topic/prompt
app.post('/api/plan', async (req, res) => {
  try {
    const { topic = '', durationSec = 24, ratio = '9:16', language = 'roman', style = 'auto' } = req.body || {};
    const targetDur = Math.max(12, Math.min(90, Number(durationSec) || 24));
    const sceneCount = Math.max(3, Math.min(10, Math.round(targetDur / 6)));
    const eachDur = +(targetDur / sceneCount).toFixed(1);

    if (ai) {
      const prompt = `You are a senior motion-graphics director planning a ${targetDur}s explainer video.
Topic: "${topic}"
Aspect Ratio: ${ratio}
Language Lock: ${language} (if "urdu", write ONLY Urdu script; if "roman", write Roman Urdu + crisp English terms; if "english", write ONLY English)
Preferred Visual Style: ${style}

Split into EXACTLY ${sceneCount} scenes (~${eachDur}s each, each scene 4-8s).
Return ONLY valid JSON with shape:
{
  "title": "short catchy project title",
  "scenes": [
    {
      "title": "short scene name",
      "durationSec": ${eachDur},
      "headline": "2-4 bold words for visual frame",
      "accentWord": "1-2 punchy highlight words",
      "subLabel": "short contextual tag",
      "visualStyle": "infographic" | "blueprint" | "mechanism" | "story" | "comparison",
      "visualBeat": "detailed 1-sentence motion-graphics direction describing objects, motion, lighting, and camera",
      "narration": "spoken line (~${Math.round(eachDur * 2)} words, strictly in locked language)",
      "accentColor": "#A8F03C"
    }
  ]
}`;
      const resp = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });
      const data = extractJson<{ title: string; scenes: any[] }>(resp.text || '{}');
      return res.json({
        ok: true,
        source: 'gemini-live',
        title: data.title || topic.slice(0, 40),
        scenes: (data.scenes || []).map((s, i) => ({
          id: `sc_${Date.now()}_${i}`,
          index: i,
          durationSec: Math.max(4, Math.min(8, Number(s.durationSec) || eachDur)),
          title: s.title || `Scene ${i + 1}`,
          headline: s.headline || 'KEY POINT',
          accentWord: s.accentWord || 'FOCUS',
          subLabel: s.subLabel || topic.slice(0, 28),
          visualStyle: s.visualStyle || 'blueprint',
          visualBeat: s.visualBeat || 'Dynamic animated explainer beat',
          narration: s.narration || '',
          accentColor: s.accentColor || '#A8F03C',
          language,
          camera: ['cinematic', 'parallax', 'punch'][i % 3],
          transition: ['iris', 'whip', 'zoom'][i % 3],
        })),
      });
    }

    // Local fallback planner when GEMINI_API_KEY is not set
    const styles = ['infographic', 'blueprint', 'mechanism', 'story', 'comparison'];
    const colors = ['#A8F03C', '#2E89FF', '#9BF08E', '#F4C419', '#F97316'];
    const words = topic.trim().split(/\s+/).filter(Boolean);
    const shortTopic = words.slice(0, 4).join(' ').toUpperCase() || 'SMART SYSTEM';

    const scenes = Array.from({ length: sceneCount }, (_, i) => ({
      id: `sc_${Date.now()}_${i}`,
      index: i,
      durationSec: eachDur,
      title: i === 0 ? 'Opening Hook' : i === sceneCount - 1 ? 'Key Takeaway' : `Core Beat ${i}`,
      headline: i === 0 ? shortTopic : i === sceneCount - 1 ? 'FINAL RESULT' : `STEP ${i + 1}`,
      accentWord: i === 0 ? 'EXPLAINED' : 'KEY INSIGHT',
      subLabel: topic.slice(0, 34) || 'AUTOMOTION V2',
      visualStyle: style === 'auto' ? styles[i % styles.length] : style,
      visualBeat: `Layered kinetic explainer visualizing part ${i + 1} of "${topic}".`,
      narration:
        language === 'urdu'
          ? `اس حصے میں ہم ${topic} کے اہم نکات کو آسان اور بصری انداز میں سمجھیں گے۔`
          : language === 'english'
          ? `In step ${i + 1}, let us break down how ${topic || 'this concept'} works with clear visual motion.`
          : `Step ${i + 1} mein dekhte hain ke ${topic || 'ye system'} kaise kaam karta hai aur iska asli faida kya hai.`,
      accentColor: colors[i % colors.length],
      language,
      camera: ['cinematic', 'parallax', 'punch'][i % 3],
      transition: ['iris', 'whip', 'zoom'][i % 3],
    }));

    return res.json({
      ok: true,
      source: 'local-procedural',
      notice: 'Set GEMINI_API_KEY in .env to enable live Gemini AI planning & custom SVG generation.',
      title: topic.trim().slice(0, 42) || 'Automotion Project',
      scenes,
    });
  } catch (err: any) {
    console.error('/api/plan error:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Plan generation failed' });
  }
});

// POST /api/generate-scene — Generates custom animated SVG + __setTimeline JS
app.post('/api/generate-scene', async (req, res) => {
  try {
    const { scene, ratio = '9:16', topic = '' } = req.body || {};
    if (!scene) return res.status(400).json({ ok: false, error: 'Missing scene payload' });
    const { w, h } = getDims(ratio);

    if (ai) {
      const prompt = `You are an elite Kurzgesagt / Vox motion-graphics SVG engineer.
Generate a RICH, DETAILED, MULTI-LAYERED animated SVG scene for:
Topic: "${topic}"
Scene Title: "${scene.title}"
Headline to show prominently: "${scene.headline}"
Sub-label: "${scene.subLabel}"
Visual Direction: "${scene.visualBeat}"
Narration (DO NOT bake subtitles inside the SVG!): "${scene.narration}"
Accent Color: "${scene.accentColor || '#A8F03C'}"
Canvas: ${w}x${h} (exact viewBox="0 0 ${w} ${h}", preserveAspectRatio="xMidYMid meet")
Safe Side Margins: strictly keep all <text> inside x=[72, ${w - 72}] and y < ${Math.round(h * 0.84)}.
Language: ${scene.language || 'roman'} (if urdu, use direction="rtl" and Nastaliq serif font).

Quality rules:
1. Include rich layered backgrounds, gradients, soft shadows/glow filters, detailed multi-part vector illustrations matching the topic (NO generic placeholder circles).
2. Give every animated object a clean <g id="..."> so the JS timeline can animate it smoothly with easing, bounce, rotation, parallax drift, and staggered reveals.
3. DO NOT include any subtitle/caption text at the bottom band.
4. Provide a pure deterministic JavaScript function body assigning window.__setTimeline = function(t, dur) { ... }; with ZERO external libraries, ZERO timers, ZERO Math.random inside __setTimeline.

Return ONLY valid JSON:
{
  "svg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 ${w} ${h}\\" preserveAspectRatio=\\"xMidYMid meet\\">...</svg>",
  "timelineJs": "window.__setTimeline = function(t, dur) { ... };"
}`;
      const resp = await ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });
      const parsed = extractJson<{ svg: string; timelineJs: string }>(resp.text || '{}');
      if (!parsed.svg || !parsed.timelineJs) {
        throw new Error('Model returned incomplete SVG/timeline payload');
      }
      return res.json({
        ok: true,
        source: 'gemini-live',
        svg: enforceSvgBounds(parsed.svg, ratio),
        timelineJs: parsed.timelineJs,
      });
    }

    // Local procedural fallback when GEMINI_API_KEY is missing
    const generated = buildLocalSceneSvg(scene, ratio);
    return res.json({ ok: true, ...generated });
  } catch (err: any) {
    console.error('/api/generate-scene error:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Scene generation failed' });
  }
});

// Catch-all JSON 404 for unknown /api/* routes (prevents HTML error leaks)
app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: 'API route not found' });
});

// =========================================================================
// VITE DEV MIDDLEWARE OR PRODUCTION STATIC SERVE
// =========================================================================
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.use((_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Automotion v2 server running on http://localhost:${PORT} (mode: ${ai ? 'gemini-live' : 'local-procedural'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
