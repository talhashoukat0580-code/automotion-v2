export type AspectRatio = '9:16' | '16:9' | '1:1';
export type LanguageLock = 'roman' | 'english' | 'urdu';
export type VisualStyle = 'auto' | 'infographic' | 'blueprint' | 'mechanism' | 'story' | 'comparison';

export interface SceneItem {
  id: string;
  index: number;
  title: string;
  durationSec: number;
  headline: string;
  accentWord: string;
  subLabel: string;
  visualStyle: Exclude<VisualStyle, 'auto'>;
  visualBeat: string;
  narration: string;
  accentColor: string;
  language: LanguageLock;
  camera: 'cinematic' | 'parallax' | 'punch' | 'locked';
  transition: 'iris' | 'whip' | 'zoom';
  // Generated motion graphics payload (editable & regenerable)
  svg?: string;
  timelineJs?: string;
  source?: string;
  genError?: string;
  generating?: boolean;
}

export interface ProjectData {
  id: string;
  title: string;
  topic: string;
  ratio: AspectRatio;
  language: LanguageLock;
  style: VisualStyle;
  updatedAt: string;
  scenes: SceneItem[];
}

export const FORMAT_DIMS: Record<AspectRatio, { w: number; h: number }> = {
  '9:16': { w: 1080, h: 1920 },
  '16:9': { w: 1920, h: 1080 },
  '1:1':  { w: 1080, h: 1080 },
};
