import { FORMAT_DIMS, ProjectData } from '../types';

export function buildCleanVoiceParagraph(project: ProjectData): string {
  return project.scenes.map((s) => (s.narration || '').trim()).filter(Boolean).join(' ');
}

export function buildSrt(project: ProjectData): string {
  const fmt = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.floor((sec % 1) * 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
  };
  let cursor = 0;
  return project.scenes
    .map((sc, i) => {
      const start = cursor;
      const end = cursor + (Number(sc.durationSec) || 6);
      cursor = end;
      return `${i + 1}\n${fmt(start)} --> ${fmt(end)}\n${sc.narration.trim()}\n`;
    })
    .join('\n');
}

export function downloadBlob(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function buildStandaloneHtml(project: ProjectData): string {
  const { w, h } = FORMAT_DIMS[project.ratio];
  const serialized = JSON.stringify(
    project.scenes.map((s) => ({
      title: s.title,
      durationSec: s.durationSec,
      narration: s.narration,
      svg: s.svg || '',
      timelineJs: s.timelineJs || '',
    }))
  );
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<title>${project.title}</title>
<style>
  body { margin: 0; background: #0B120C; color: #fff; font-family: system-ui, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; }
  .stage { position: relative; width: min(92vw, ${Math.round((w / h) * 82)}vh); aspect-ratio: ${w}/${h}; overflow: hidden; border-radius: 14px; background: #000; box-shadow: 0 24px 60px rgba(0,0,0,0.5); }
  svg { width: 100%; height: 100%; display: block; }
  .sub { position: absolute; bottom: 8%; left: 7%; right: 7%; text-align: center; background: rgba(11,18,12,0.82); padding: 10px 16px; border-radius: 12px; font-weight: 700; font-size: clamp(14px, 2.2vw, 24px); }
</style>
</head>
<body>
<div class="stage"><div id="mount" style="width:100%;height:100%"></div><div id="sub" class="sub"></div></div>
<script>
const SCENES = ${serialized};
let t = 0, last = performance.now(), curIdx = -1;
const total = SCENES.reduce((a, s) => a + s.durationSec, 0);
function mountScene(i) {
  curIdx = i;
  const sc = SCENES[i];
  document.getElementById('mount').innerHTML = sc.svg;
  window.__setTimeline = null;
  try { (0, eval)(sc.timelineJs); } catch (e) { console.error(e); }
}
function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  t = (t + dt) % Math.max(1, total);
  let acc = 0, idx = 0, local = 0;
  for (let i = 0; i < SCENES.length; i++) {
    if (t < acc + SCENES[i].durationSec || i === SCENES.length - 1) { idx = i; local = t - acc; break; }
    acc += SCENES[i].durationSec;
  }
  if (idx !== curIdx) mountScene(idx);
  if (typeof window.__setTimeline === 'function') window.__setTimeline(local, SCENES[idx].durationSec);
  document.getElementById('sub').textContent = SCENES[idx].narration || '';
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
</script>
</body>
</html>`;
}
