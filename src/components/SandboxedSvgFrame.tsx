import { useEffect, useMemo, useRef } from 'react';
import { AspectRatio, FORMAT_DIMS } from '../types';

interface Props {
  svg: string;
  timelineJs: string;
  localTime: number;
  durationSec: number;
  ratio: AspectRatio;
}

export function SandboxedSvgFrame({ svg, timelineJs, localTime, durationSec, ratio }: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { w, h } = FORMAT_DIMS[ratio];

  const srcDoc = useMemo(() => {
    const safeJs = (timelineJs || '').replace(/<\/script>/gi, '<\\/script>');
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
  svg { width: 100%; height: 100%; display: block; }
</style>
</head>
<body>
${svg || `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"></svg>`}
<script>
try {
  ${safeJs}
} catch (err) {
  console.error('Timeline script error:', err);
}
window.addEventListener('message', function(ev) {
  if (ev.data && ev.data.type === 'SET_TIME' && typeof window.__setTimeline === 'function') {
    try { window.__setTimeline(ev.data.t, ev.data.dur); } catch (e) {}
  }
});
if (typeof window.__setTimeline === 'function') {
  try { window.__setTimeline(0, ${Math.max(0.1, durationSec)}); } catch (e) {}
}
</script>
</body>
</html>`;
  }, [svg, timelineJs, w, h, durationSec]);

  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: 'SET_TIME', t: localTime, dur: durationSec }, '*');
  }, [localTime, durationSec, srcDoc]);

  return (
    <iframe
      ref={iframeRef}
      title="Motion Scene Preview"
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      className="w-full h-full border-0 block bg-black"
    />
  );
}
