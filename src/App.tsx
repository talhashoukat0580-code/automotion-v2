import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles, Play, Pause, RotateCcw, Plus, Trash2, Copy, Download,
  ChevronUp, ChevronDown, RefreshCw, ShieldAlert, CheckCircle2,
  Film, FileText, Wand2, Layers, Settings2,
} from 'lucide-react';
import { AspectRatio, FORMAT_DIMS, LanguageLock, ProjectData, SceneItem, VisualStyle } from './types';
import { SandboxedSvgFrame } from './components/SandboxedSvgFrame';
import { buildCleanVoiceParagraph, buildSrt, buildStandaloneHtml, downloadBlob } from './utils/exportHelpers';

const STORAGE_KEY = 'automotion_v2_fullstack_projects';

const PRESET_TOPICS = [
  'How a quadcopter drone balances yaw torque using CW and CCW propellers',
  'Step by step concrete block boundary wall construction with foundation',
  'StudentCare.pk platform growth trusted by 5,60,000+ students',
  'Two rice farmers: protective mesh net saves crop from bird attack',
];

type Tab = 'create' | 'script' | 'studio' | 'export';

export default function App() {
  const [tab, setTab] = useState<Tab>('create');
  const [health, setHealth] = useState<{ aiConfigured: boolean; model: string; mode: string } | null>(null);
  const [projects, setProjects] = useState<ProjectData[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [project, setProject] = useState<ProjectData | null>(() => projects[0] || null);

  // Create form state
  const [topic, setTopic] = useState(PRESET_TOPICS[0]);
  const [durationSec, setDurationSec] = useState(24);
  const [ratio, setRatio] = useState<AspectRatio>('9:16');
  const [language, setLanguage] = useState<LanguageLock>('roman');
  const [style, setStyle] = useState<VisualStyle>('auto');
  const [planning, setPlanning] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);

  // Studio playback state
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [time, setTime] = useState(0);
  const [safeZone, setSafeZone] = useState(false);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const rafRef = useRef<number | null>(null);
  const lastRef = useRef<number>(performance.now());

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => setHealth({ aiConfigured: false, model: 'offline', mode: 'offline' }));
  }, []);

  const persistProject = (updated: ProjectData) => {
    const stamped = { ...updated, updatedAt: new Date().toISOString() };
    setProject(stamped);
    setProjects((prev) => {
      const next = [stamped, ...prev.filter((p) => p.id !== stamped.id)];
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const totalDur = useMemo(
    () => (project ? project.scenes.reduce((a, s) => a + (Number(s.durationSec) || 6), 0) : 0),
    [project]
  );

  // Playback loop
  useEffect(() => {
    if (tab !== 'studio' || !playing || !project || !project.scenes.length) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }
    lastRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastRef.current) / 1000);
      lastRef.current = now;
      setTime((prev) => {
        const next = prev + dt;
        return next >= totalDur ? 0 : next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [tab, playing, totalDur, project]);

  const currentPlayback = useMemo(() => {
    if (!project || !project.scenes.length) return { index: 0, local: 0, scene: null as SceneItem | null };
    let acc = 0;
    for (let i = 0; i < project.scenes.length; i++) {
      const d = Number(project.scenes[i].durationSec) || 6;
      if (time < acc + d || i === project.scenes.length - 1) {
        return { index: i, local: Math.max(0, Math.min(d, time - acc)), scene: project.scenes[i] };
      }
      acc += d;
    }
    return { index: 0, local: 0, scene: project.scenes[0] };
  }, [project, time]);

  // API: Generate Plan
  const handleCreatePlan = async () => {
    if (!topic.trim()) return;
    setPlanning(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, durationSec, ratio, language, style }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to plan project');
      const newProj: ProjectData = {
        id: `proj_${Date.now()}`,
        title: data.title || topic.slice(0, 42),
        topic,
        ratio,
        language,
        style,
        updatedAt: new Date().toISOString(),
        scenes: data.scenes || [],
      };
      persistProject(newProj);
      setSelectedIdx(0);
      setTime(0);
      if (data.notice) setBannerMsg(data.notice);
      setTab('script');
    } catch (err: any) {
      setBannerMsg(`Error: ${err.message}`);
    } finally {
      setPlanning(false);
    }
  };

  // API: Generate Single Scene SVG
  const generateSingleScene = async (proj: ProjectData, idx: number): Promise<ProjectData> => {
    const sc = proj.scenes[idx];
    if (!sc) return proj;
    const marking: ProjectData = {
      ...proj,
      scenes: proj.scenes.map((s, i) => (i === idx ? { ...s, generating: true, genError: undefined } : s)),
    };
    persistProject(marking);

    try {
      const res = await fetch('/api/generate-scene', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scene: sc, ratio: proj.ratio, topic: proj.topic }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Scene generation failed');
      const done: ProjectData = {
        ...marking,
        scenes: marking.scenes.map((s, i) =>
          i === idx
            ? { ...s, generating: false, genError: undefined, svg: data.svg, timelineJs: data.timelineJs, source: data.source }
            : s
        ),
      };
      persistProject(done);
      return done;
    } catch (err: any) {
      const failed: ProjectData = {
        ...marking,
        scenes: marking.scenes.map((s, i) =>
          i === idx ? { ...s, generating: false, genError: err?.message || 'Generation failed' } : s
        ),
      };
      persistProject(failed);
      return failed;
    }
  };

  const handleGenerateAll = async () => {
    if (!project) return;
    setTab('studio');
    let latest = project;
    for (let i = 0; i < latest.scenes.length; i++) {
      latest = await generateSingleScene(latest, i);
    }
    setSelectedIdx(0);
    setTime(0);
  };

  const updateScene = (idx: number, patch: Partial<SceneItem>) => {
    if (!project) return;
    persistProject({
      ...project,
      scenes: project.scenes.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    });
  };

  const jumpToScene = (idx: number) => {
    if (!project) return;
    const acc = project.scenes.slice(0, idx).reduce((a, s) => a + (Number(s.durationSec) || 6), 0);
    setSelectedIdx(idx);
    setTime(acc + 0.01);
  };

  const moveScene = (idx: number, dir: -1 | 1) => {
    if (!project) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= project.scenes.length) return;
    const copy = [...project.scenes];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    persistProject({ ...project, scenes: copy.map((s, i) => ({ ...s, index: i })) });
  };

  const activeScene = project?.scenes[selectedIdx] || null;
  const dims = project ? FORMAT_DIMS[project.ratio] : FORMAT_DIMS['9:16'];

  // Subtitle chunk helper (word highlight outside SVG)
  const subtitleChunk = useMemo(() => {
    const sc = currentPlayback.scene;
    if (!sc || !sc.narration) return { words: [] as string[], activeIdx: -1 };
    const all = sc.narration.trim().split(/\s+/);
    const active = Math.min(all.length - 1, Math.floor((currentPlayback.local / Math.max(0.1, sc.durationSec)) * all.length));
    const start = Math.floor(active / 7) * 7;
    return { words: all.slice(start, start + 7), activeIdx: active - start };
  }, [currentPlayback]);

  return (
    <div className="min-h-screen flex flex-col bg-[#0B120C] text-[#F1F5EE]">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-[#263126] bg-[#161C16] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#A8F03C] text-[#0B120C] font-black text-sm flex items-center justify-center">
            A2
          </div>
          <div>
            <div className="text-sm font-bold leading-tight">Automotion v2</div>
            <div className="text-xs text-[#9AA79A] flex items-center gap-1.5">
              {health?.aiConfigured ? (
                <><CheckCircle2 className="w-3.5 h-3.5 text-[#A8F03C]" /> Live Gemini ({health.model})</>
              ) : (
                <><ShieldAlert className="w-3.5 h-3.5 text-amber-400" /> Local Procedural Engine (add GEMINI_API_KEY in .env for live AI)</>
              )}
            </div>
          </div>
        </div>

        <nav className="flex items-center gap-1 rounded-xl border border-[#263126] bg-[#0B120C] p-1">
          {([
            ['create', '1. Create', Wand2],
            ['script', '2. Script & Plan', FileText],
            ['studio', '3. Studio', Film],
            ['export', '4. Export', Download],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              disabled={id !== 'create' && !project}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition disabled:opacity-40 ${
                tab === id ? 'bg-[#A8F03C] text-[#0B120C]' : 'text-[#9AA79A] hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </nav>
      </header>

      {bannerMsg && (
        <div className="mx-4 mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-200 flex items-center justify-between">
          <span>{bannerMsg}</span>
          <button onClick={() => setBannerMsg(null)} className="text-amber-300 font-bold ml-4">×</button>
        </div>
      )}

      {/* TAB 1: CREATE */}
      {tab === 'create' && (
        <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 rounded-2xl border border-[#263126] bg-[#161C16] p-5 space-y-4">
            <div>
              <h1 className="text-xl font-extrabold tracking-tight">Create AI Motion Graphics Video</h1>
              <p className="text-xs text-[#9AA79A] mt-1">
                Prompt likhein → AI plan aur locked-language script banaye → Custom animated SVG scenes generate &amp; edit karein.
              </p>
            </div>

            <textarea
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              rows={4}
              className="w-full rounded-xl border border-[#263126] bg-[#0B120C] p-3 text-sm focus:outline-none focus:border-[#A8F03C]"
              placeholder="Enter your video topic or prompt..."
            />

            <div className="flex flex-wrap gap-2">
              {PRESET_TOPICS.map((p) => (
                <button
                  key={p}
                  onClick={() => setTopic(p)}
                  className="text-xs px-2.5 py-1 rounded-lg border border-[#263126] bg-[#0B120C] text-[#9AA79A] hover:border-[#A8F03C] hover:text-white transition"
                >
                  {p.slice(0, 36)}…
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-[#9AA79A]">Duration</span>
                <select value={durationSec} onChange={(e) => setDurationSec(Number(e.target.value))} className="w-full rounded-lg border border-[#263126] bg-[#0B120C] p-2">
                  <option value={18}>18s (3 scenes)</option>
                  <option value={24}>24s (4 scenes)</option>
                  <option value={30}>30s (5 scenes)</option>
                  <option value={36}>36s (6 scenes)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[#9AA79A]">Aspect Ratio</span>
                <select value={ratio} onChange={(e) => setRatio(e.target.value as AspectRatio)} className="w-full rounded-lg border border-[#263126] bg-[#0B120C] p-2">
                  <option value="9:16">9:16 (1080×1920)</option>
                  <option value="1:1">1:1 (1080×1080)</option>
                  <option value="16:9">16:9 (1920×1080)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[#9AA79A]">Language Lock</span>
                <select value={language} onChange={(e) => setLanguage(e.target.value as LanguageLock)} className="w-full rounded-lg border border-[#263126] bg-[#0B120C] p-2">
                  <option value="roman">Roman Urdu / English</option>
                  <option value="english">English</option>
                  <option value="urdu">Urdu (RTL Nastaliq)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[#9AA79A]">Style</span>
                <select value={style} onChange={(e) => setStyle(e.target.value as VisualStyle)} className="w-full rounded-lg border border-[#263126] bg-[#0B120C] p-2">
                  <option value="auto">Auto Mix</option>
                  <option value="infographic">Kinetic Proof</option>
                  <option value="blueprint">Isometric Blueprint</option>
                  <option value="mechanism">Tech Mechanism</option>
                  <option value="story">2D Story</option>
                  <option value="comparison">Stats Comparison</option>
                </select>
              </label>
            </div>

            <button
              onClick={handleCreatePlan}
              disabled={planning}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#A8F03C] text-[#0B120C] text-sm font-bold flex items-center justify-center gap-2 hover:brightness-95 disabled:opacity-60"
            >
              <Sparkles className="w-4 h-4" />
              {planning ? 'Planning Scenes…' : 'Generate Plan & Script →'}
            </button>
          </div>

          <aside className="lg:col-span-4 rounded-2xl border border-[#263126] bg-[#161C16] p-4 space-y-3">
            <h2 className="text-sm font-bold">Saved Projects ({projects.length})</h2>
            <div className="space-y-2 max-h-[420px] overflow-y-auto">
              {projects.length === 0 && (
                <div className="text-xs text-[#9AA79A] py-6 text-center">No projects yet. Create your first video!</div>
              )}
              {projects.map((p) => (
                <div key={p.id} className="rounded-xl border border-[#263126] bg-[#0B120C] p-3 space-y-2">
                  <div className="text-xs font-bold truncate">{p.title}</div>
                  <div className="text-xs text-[#9AA79A]">{p.scenes.length} scenes • {p.ratio} • {p.language}</div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => { setProject(p); setSelectedIdx(0); setTime(0); setTab('studio'); }}
                      className="px-2.5 py-1 rounded-md bg-[#A8F03C] text-[#0B120C] text-xs font-bold"
                    >
                      Open
                    </button>
                    {confirmDelId === p.id ? (
                      <>
                        <button
                          onClick={() => {
                            const next = projects.filter((x) => x.id !== p.id);
                            setProjects(next);
                            localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
                            if (project?.id === p.id) setProject(next[0] || null);
                            setConfirmDelId(null);
                          }}
                          className="px-2 py-1 rounded-md bg-red-500 text-white text-xs font-bold"
                        >
                          Delete
                        </button>
                        <button onClick={() => setConfirmDelId(null)} className="px-2 py-1 rounded-md border border-[#263126] text-xs">
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => setConfirmDelId(p.id)}
                        className="px-2 py-1 rounded-md border border-[#263126] text-xs text-[#9AA79A] hover:text-red-400"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </main>
      )}

      {/* TAB 2: SCRIPT & PLAN */}
      {tab === 'script' && project && (
        <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-5">
          <div className="rounded-2xl border border-[#263126] bg-[#161C16] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold">Clean Voice Script</h2>
                <p className="text-xs text-[#9AA79A]">All scene narrations merged cleanly — ready for recording.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => navigator.clipboard?.writeText(buildCleanVoiceParagraph(project))}
                  className="px-3 py-1.5 rounded-lg border border-[#263126] bg-[#0B120C] text-xs font-semibold flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy
                </button>
                <button
                  onClick={() => downloadBlob('voice-script.txt', buildCleanVoiceParagraph(project))}
                  className="px-3 py-1.5 rounded-lg border border-[#263126] bg-[#0B120C] text-xs font-semibold"
                >
                  .TXT
                </button>
                <button
                  onClick={() => downloadBlob('subtitles.srt', buildSrt(project))}
                  className="px-3 py-1.5 rounded-lg border border-[#263126] bg-[#0B120C] text-xs font-semibold"
                >
                  .SRT
                </button>
                <button
                  onClick={handleGenerateAll}
                  className="px-4 py-1.5 rounded-lg bg-[#A8F03C] text-[#0B120C] text-xs font-bold flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Generate All Motion Scenes →
                </button>
              </div>
            </div>
            <div className={`rounded-xl border border-[#263126] bg-[#0B120C] p-3.5 text-sm leading-relaxed ${project.language === 'urdu' ? 'rtl-urdu' : ''}`}>
              {buildCleanVoiceParagraph(project)}
            </div>
          </div>

          <div className="space-y-3">
            {project.scenes.map((sc, i) => (
              <div key={sc.id} className="rounded-2xl border border-[#263126] bg-[#161C16] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-md bg-[#A8F03C] text-[#0B120C] text-xs font-black flex items-center justify-center">
                      {i + 1}
                    </span>
                    <input
                      value={sc.title}
                      onChange={(e) => updateScene(i, { title: e.target.value })}
                      className="font-bold text-sm bg-transparent border-b border-transparent focus:border-[#A8F03C] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs">
                    <input
                      type="number"
                      min={4}
                      max={8}
                      step={0.5}
                      value={sc.durationSec}
                      onChange={(e) => updateScene(i, { durationSec: Number(e.target.value) || 6 })}
                      className="w-16 rounded border border-[#263126] bg-[#0B120C] px-2 py-1 font-mono"
                    />
                    <button onClick={() => moveScene(i, -1)} className="p-1 rounded border border-[#263126] bg-[#0B120C]"><ChevronUp className="w-3.5 h-3.5" /></button>
                    <button onClick={() => moveScene(i, 1)} className="p-1 rounded border border-[#263126] bg-[#0B120C]"><ChevronDown className="w-3.5 h-3.5" /></button>
                    <button
                      onClick={async () => {
                        setSelectedIdx(i);
                        setTab('studio');
                        await generateSingleScene(project, i);
                      }}
                      className="px-2.5 py-1 rounded bg-[#A8F03C] text-[#0B120C] font-bold"
                    >
                      Generate Scene
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <input value={sc.headline} onChange={(e) => updateScene(i, { headline: e.target.value })} className="rounded-lg border border-[#263126] bg-[#0B120C] px-2.5 py-1.5" placeholder="Headline" />
                  <input value={sc.subLabel} onChange={(e) => updateScene(i, { subLabel: e.target.value })} className="rounded-lg border border-[#263126] bg-[#0B120C] px-2.5 py-1.5" placeholder="Sub-label" />
                  <input value={sc.visualBeat} onChange={(e) => updateScene(i, { visualBeat: e.target.value })} className="rounded-lg border border-[#263126] bg-[#0B120C] px-2.5 py-1.5" placeholder="Visual beat" />
                </div>
                <textarea
                  rows={2}
                  value={sc.narration}
                  onChange={(e) => updateScene(i, { narration: e.target.value })}
                  className={`w-full rounded-lg border border-[#263126] bg-[#0B120C] px-2.5 py-2 text-xs resize-none ${project.language === 'urdu' ? 'rtl-urdu' : ''}`}
                />
              </div>
            ))}
          </div>
        </main>
      )}

      {/* TAB 3: STUDIO */}
      {tab === 'studio' && project && (
        <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
          {/* Scene list */}
          <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[#263126] bg-[#161C16] p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#9AA79A] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" /> Scenes ({project.scenes.length})
              </span>
              <button
                onClick={handleGenerateAll}
                className="text-xs font-bold px-2.5 py-1 rounded-md bg-[#A8F03C] text-[#0B120C]"
              >
                Generate All
              </button>
            </div>
            <div className="space-y-1.5 max-h-[60vh] overflow-y-auto">
              {project.scenes.map((sc, i) => (
                <button
                  key={sc.id}
                  onClick={() => jumpToScene(i)}
                  className={`w-full text-left rounded-xl border p-2.5 text-xs transition ${
                    i === selectedIdx ? 'border-[#A8F03C] bg-[#A8F03C]/10' : 'border-[#263126] bg-[#0B120C]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold truncate">{i + 1}. {sc.title}</span>
                    <span className="font-mono text-[11px] text-[#9AA79A]">{sc.durationSec}s</span>
                  </div>
                  <div className="text-[11px] mt-1 flex items-center justify-between text-[#9AA79A]">
                    <span>{sc.generating ? 'Generating…' : sc.genError ? 'Error — Retry' : sc.svg ? `Ready (${sc.source})` : 'Not generated'}</span>
                    <span className="w-2.5 h-2.5 rounded-full" style={{ background: sc.accentColor }} />
                  </div>
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                const newSc: SceneItem = {
                  id: `sc_${Date.now()}`,
                  index: project.scenes.length,
                  title: 'New Scene',
                  durationSec: 6,
                  headline: 'NEW INSIGHT',
                  accentWord: 'KEY',
                  subLabel: 'EDITABLE SCENE',
                  visualStyle: 'comparison',
                  visualBeat: 'Kinetic comparison motion scene',
                  narration: 'Yahan apne naye scene ka voiceover likhein.',
                  accentColor: '#A8F03C',
                  language: project.language,
                  camera: 'cinematic',
                  transition: 'iris',
                };
                persistProject({ ...project, scenes: [...project.scenes, newSc] });
                setSelectedIdx(project.scenes.length);
              }}
              className="w-full py-2 rounded-lg border border-dashed border-[#263126] text-xs font-semibold text-[#9AA79A] hover:border-[#A8F03C] hover:text-white flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add Scene
            </button>
          </aside>

          {/* Center preview */}
          <section className="lg:col-span-6 p-4 flex flex-col items-center justify-between gap-3 bg-[#0B120C]">
            <div className="w-full max-w-xl flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex gap-1 rounded-lg border border-[#263126] bg-[#161C16] p-0.5">
                {(['9:16', '1:1', '16:9'] as AspectRatio[]).map((r) => (
                  <button
                    key={r}
                    onClick={() => persistProject({ ...project, ratio: r })}
                    className={`px-2.5 py-1 rounded-md font-semibold ${project.ratio === r ? 'bg-[#A8F03C] text-[#0B120C]' : 'text-[#9AA79A]'}`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5">
                <button onClick={() => setSafeZone((v) => !v)} className="px-2.5 py-1 rounded-lg border border-[#263126] bg-[#161C16]">
                  Safe Zone: {safeZone ? 'On' : 'Off'}
                </button>
                <button onClick={() => setShowSubtitles((v) => !v)} className="px-2.5 py-1 rounded-lg border border-[#263126] bg-[#161C16]">
                  Subtitles: {showSubtitles ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            <div
              className="relative rounded-xl overflow-hidden shadow-2xl border border-[#263126] bg-black"
              style={{
                aspectRatio: `${dims.w} / ${dims.h}`,
                height: project.ratio === '9:16' ? 'min(62vh, 580px)' : 'auto',
                width: project.ratio === '9:16' ? 'auto' : 'min(100%, 620px)',
              }}
            >
              {currentPlayback.scene?.svg ? (
                <SandboxedSvgFrame
                  svg={currentPlayback.scene.svg}
                  timelineJs={currentPlayback.scene.timelineJs || ''}
                  localTime={currentPlayback.local}
                  durationSec={currentPlayback.scene.durationSec}
                  ratio={project.ratio}
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center gap-3">
                  {currentPlayback.scene?.generating ? (
                    <><RefreshCw className="w-7 h-7 animate-spin text-[#A8F03C]" /><div className="text-xs font-semibold">Generating custom SVG scene…</div></>
                  ) : currentPlayback.scene?.genError ? (
                    <>
                      <ShieldAlert className="w-7 h-7 text-red-400" />
                      <div className="text-xs text-red-300">{currentPlayback.scene.genError}</div>
                      <button
                        onClick={() => generateSingleScene(project, currentPlayback.index)}
                        className="px-4 py-1.5 rounded-lg bg-[#A8F03C] text-[#0B120C] text-xs font-bold"
                      >
                        Retry Scene
                      </button>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-7 h-7 text-[#A8F03C]" />
                      <div className="text-xs text-[#9AA79A]">Scene not generated yet.</div>
                      <button
                        onClick={() => generateSingleScene(project, currentPlayback.index)}
                        className="px-4 py-1.5 rounded-lg bg-[#A8F03C] text-[#0B120C] text-xs font-bold"
                      >
                        Generate This Scene
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Shared Subtitle Layer OUTSIDE SVG */}
              {showSubtitles && subtitleChunk.words.length > 0 && (
                <div className="pointer-events-none absolute left-[7%] right-[7%] bottom-[7%] flex justify-center">
                  <div className={`bg-[#0B120C]/85 border border-white/15 rounded-xl px-3.5 py-2 text-center text-sm font-bold leading-snug ${project.language === 'urdu' ? 'rtl-urdu' : ''}`}>
                    {subtitleChunk.words.map((w, i) => (
                      <span key={i} className={i === subtitleChunk.activeIdx ? 'text-[#A8F03C]' : 'text-white'}>
                        {w}{' '}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* 72px Safe Zone overlay */}
              {safeZone && (
                <div
                  className="pointer-events-none absolute border-2 border-dashed border-[#A8F03C]/80"
                  style={{
                    left: `${(72 / dims.w) * 100}%`,
                    right: `${(72 / dims.w) * 100}%`,
                    top: `${(72 / dims.h) * 100}%`,
                    bottom: `${(72 / dims.h) * 100}%`,
                  }}
                />
              )}
            </div>

            {/* Transport */}
            <div className="w-full max-w-xl rounded-xl border border-[#263126] bg-[#161C16] p-3 space-y-2">
              <input
                type="range"
                min={0}
                max={Math.max(1, totalDur)}
                step={0.01}
                value={time}
                onChange={(e) => setTime(Number(e.target.value))}
                className="studio-slider w-full"
              />
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <button onClick={() => setTime(0)} className="p-1.5 rounded-lg border border-[#263126] bg-[#0B120C]"><RotateCcw className="w-3.5 h-3.5" /></button>
                  <button
                    onClick={() => setPlaying((p) => !p)}
                    className="px-4 py-1.5 rounded-lg bg-[#A8F03C] text-[#0B120C] font-bold flex items-center gap-1"
                  >
                    {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {playing ? 'Pause' : 'Play'}
                  </button>
                </div>
                <span className="font-mono text-[#9AA79A] tabular-nums">{time.toFixed(1)}s / {totalDur.toFixed(1)}s</span>
              </div>
            </div>
          </section>

          {/* Right Inspector */}
          <aside className="lg:col-span-3 border-t lg:border-t-0 lg:border-l border-[#263126] bg-[#161C16] p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-[#263126] pb-2">
              <span className="font-bold uppercase tracking-wider text-[#9AA79A] flex items-center gap-1.5">
                <Settings2 className="w-3.5 h-3.5" /> Edit Scene {selectedIdx + 1}
              </span>
              {activeScene && (
                <button
                  onClick={() => generateSingleScene(project, selectedIdx)}
                  className="px-2 py-1 rounded bg-[#A8F03C] text-[#0B120C] font-bold flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" /> Regenerate
                </button>
              )}
            </div>

            {activeScene && (
              <div className="space-y-3">
                <label className="block space-y-1">
                  <span className="text-[#9AA79A]">Headline</span>
                  <input value={activeScene.headline} onChange={(e) => updateScene(selectedIdx, { headline: e.target.value })} className="w-full rounded-lg border border-[#263126] bg-[#0B120C] px-2.5 py-1.5" />
                </label>
                <label className="block space-y-1">
                  <span className="text-[#9AA79A]">Sub-label</span>
                  <input value={activeScene.subLabel} onChange={(e) => updateScene(selectedIdx, { subLabel: e.target.value })} className="w-full rounded-lg border border-[#263126] bg-[#0B120C] px-2.5 py-1.5" />
                </label>
                <label className="block space-y-1">
                  <span className="text-[#9AA79A]">Visual Direction (for AI Regenerate)</span>
                  <textarea rows={2} value={activeScene.visualBeat} onChange={(e) => updateScene(selectedIdx, { visualBeat: e.target.value })} className="w-full rounded-lg border border-[#263126] bg-[#0B120C] px-2.5 py-1.5 resize-none" />
                </label>
                <label className="block space-y-1">
                  <span className="text-[#9AA79A]">Narration / Subtitle</span>
                  <textarea rows={3} value={activeScene.narration} onChange={(e) => updateScene(selectedIdx, { narration: e.target.value })} className={`w-full rounded-lg border border-[#263126] bg-[#0B120C] px-2.5 py-1.5 resize-none ${project.language === 'urdu' ? 'rtl-urdu' : ''}`} />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[#9AA79A]">Duration (s)</span>
                    <input type="number" min={4} max={8} step={0.5} value={activeScene.durationSec} onChange={(e) => updateScene(selectedIdx, { durationSec: Number(e.target.value) || 6 })} className="w-full rounded-lg border border-[#263126] bg-[#0B120C] px-2 py-1.5 font-mono" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#9AA79A]">Accent Color</span>
                    <input type="color" value={activeScene.accentColor} onChange={(e) => updateScene(selectedIdx, { accentColor: e.target.value })} className="w-full h-8 rounded border border-[#263126] bg-[#0B120C]" />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-[#9AA79A]">Visual Style</span>
                  <select value={activeScene.visualStyle} onChange={(e) => updateScene(selectedIdx, { visualStyle: e.target.value as any })} className="w-full rounded-lg border border-[#263126] bg-[#0B120C] px-2.5 py-1.5">
                    <option value="infographic">Kinetic Proof</option>
                    <option value="blueprint">Isometric Blueprint</option>
                    <option value="mechanism">Tech Mechanism</option>
                    <option value="story">2D Story</option>
                    <option value="comparison">Stats Comparison</option>
                  </select>
                </label>
                {project.scenes.length > 1 && (
                  <button
                    onClick={() => {
                      const next = project.scenes.filter((_, i) => i !== selectedIdx);
                      persistProject({ ...project, scenes: next });
                      setSelectedIdx(Math.max(0, selectedIdx - 1));
                    }}
                    className="w-full py-1.5 rounded-lg border border-red-500/40 text-red-400 font-semibold flex items-center justify-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete Scene
                  </button>
                )}
              </div>
            )}
          </aside>
        </main>
      )}

      {/* TAB 4: EXPORT */}
      {tab === 'export' && project && (
        <main className="flex-1 max-w-4xl w-full mx-auto p-4 sm:p-6 space-y-4">
          <div className="rounded-2xl border border-[#263126] bg-[#161C16] p-6 space-y-4">
            <h2 className="text-lg font-extrabold">Export Project</h2>
            <p className="text-xs text-[#9AA79A]">
              {project.title} • {project.scenes.length} scenes • {totalDur.toFixed(1)}s • {dims.w}×{dims.h}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
              <button
                onClick={() => downloadBlob(`${project.title.replace(/\W+/g, '_')}.html`, buildStandaloneHtml(project), 'text/html')}
                className="rounded-xl border border-[#A8F03C]/50 bg-[#A8F03C]/10 p-4 text-left hover:opacity-90"
              >
                <div className="font-bold text-sm">Standalone Animated Player (.HTML)</div>
                <div className="text-xs text-[#9AA79A] mt-1">Single playable file containing all animated SVG scenes &amp; subtitles.</div>
              </button>
              <button
                onClick={() => downloadBlob('subtitles.srt', buildSrt(project))}
                className="rounded-xl border border-[#263126] bg-[#0B120C] p-4 text-left hover:border-[#A8F03C]"
              >
                <div className="font-bold text-sm">Subtitles (.SRT)</div>
                <div className="text-xs text-[#9AA79A] mt-1">Exact scene-timed caption file for Premiere, CapCut, or YouTube.</div>
              </button>
              <button
                onClick={() => downloadBlob('voice-script.txt', buildCleanVoiceParagraph(project))}
                className="rounded-xl border border-[#263126] bg-[#0B120C] p-4 text-left hover:border-[#A8F03C]"
              >
                <div className="font-bold text-sm">Clean Voice Script (.TXT)</div>
                <div className="text-xs text-[#9AA79A] mt-1">Single clean narration paragraph ready for voiceover recording.</div>
              </button>
              <button
                onClick={() => downloadBlob(`${project.title.replace(/\W+/g, '_')}.json`, JSON.stringify(project, null, 2), 'application/json')}
                className="rounded-xl border border-[#263126] bg-[#0B120C] p-4 text-left hover:border-[#A8F03C]"
              >
                <div className="font-bold text-sm">Editable Project Backup (.JSON)</div>
                <div className="text-xs text-[#9AA79A] mt-1">Full editable project including generated SVGs &amp; scripts.</div>
              </button>
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
