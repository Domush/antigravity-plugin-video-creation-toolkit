import React from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Play,
  Pause,
  Volume2,
  Sparkles,
} from 'lucide-react';
import {
  ACTIVE_BRAND,
  SWATCH_ENTRIES,
  RUNTIMES,
  LEARNED_RULES,
  SCRIPT_BEATS,
  SHOTS,
  QA_FRAMES,
} from './studioMockData.js';

export function StudioCorePanels({ sectionId, playingId, onToggleAudio }) {
  if (sectionId === 'runtime-health') {
    return (
      <div className="flex flex-wrap gap-2">
        {RUNTIMES.map((rt) => (
          <div
            key={rt.name}
            title={rt.detail}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono border ${
              rt.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            }`}
          >
            {rt.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            )}
            <span>{rt.name}</span>
            {rt.hint && <span className="text-amber-200/75 hidden sm:inline">({rt.hint})</span>}
          </div>
        ))}
      </div>
    );
  }

  if (sectionId === 'brand-system') {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {SWATCH_ENTRIES.map(([name, hex]) => (
            <div key={name} className="bg-slate-900/70 border border-slate-800 rounded-lg p-2 space-y-1">
              <div className="h-7 rounded border border-slate-700" style={{ backgroundColor: hex }} />
              <div className="text-[10px] font-mono text-slate-200 truncate">{name}</div>
              <div className="text-[10px] font-mono text-slate-500">{hex}</div>
            </div>
          ))}
        </div>
        <div className="text-[11px] font-mono text-slate-400 flex flex-wrap gap-3">
          <span>Aspect: {ACTIVE_BRAND.aspectRatio}</span>
          <span>Target: {ACTIVE_BRAND.resolution} @ {ACTIVE_BRAND.fps}fps</span>
          <span>Source: .vct/brand-design-system.json</span>
        </div>
      </div>
    );
  }

  if (sectionId === 'learned-rules') {
    return (
      <div className="space-y-2">
        {LEARNED_RULES.map((item) => (
          <div
            key={`${item.ts}-${item.category}`}
            className="bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 text-xs font-mono flex flex-wrap items-center justify-between gap-2"
          >
            <span className="text-emerald-300">{item.rule}</span>
            <span className="text-[10px] text-slate-400">
              [{item.date} • {item.ts} • {item.category}]
            </span>
          </div>
        ))}
      </div>
    );
  }

  if (sectionId === 'script') {
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
          <span>Tone: Sharp Developer Concise • 150 WPM • Forbidden: &ldquo;game-changer&rdquo;</span>
          <span className="text-emerald-300">pauseAfterMs parity synced ✓</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {SCRIPT_BEATS.map((beat) => (
            <div key={beat.id} className="bg-slate-900/80 border border-slate-800 rounded-lg p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono">
                <span className="text-emerald-400 font-bold">{beat.id}</span>
                <span className="text-slate-400">{beat.sec}</span>
              </div>
              <div className="text-xs font-semibold text-white">{beat.title}</div>
              <p className="text-[11px] text-slate-300 leading-relaxed">&ldquo;{beat.text}&rdquo;</p>
              <div className="text-[10px] font-mono text-cyan-300">{beat.cue}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (sectionId === 'voiceover') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        <div className="lg:col-span-6 bg-slate-900/80 border border-slate-800 rounded-lg p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-slate-300 flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
              Master Voiceover (Higgs Audio v3)
            </span>
            <span className="text-cyan-300">audio.cpp v0.9.7 • q8_0</span>
          </div>
          <div className="flex items-center gap-3 bg-slate-950 border border-slate-800 rounded-lg p-2.5">
            <button
              type="button"
              onClick={() => onToggleAudio('master')}
              className="w-8 h-8 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center justify-center shrink-0 transition-colors"
              aria-label="Toggle master voiceover preview"
            >
              {playingId === 'master' ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                <span className="truncate">voiceover.wav (16.5s • 44.1kHz)</span>
                <span className="text-emerald-400">{playingId === 'master' ? '0:07 / 0:16' : '0:00 / 0:16'}</span>
              </div>
              <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div className={`h-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-all ${playingId === 'master' ? 'w-5/12' : 'w-0'}`} />
              </div>
            </div>
          </div>
          <div className="text-[11px] font-mono text-slate-400">
            Zero-Shot Clone: <span className="text-indigo-300">founder-voice.wav</span> + verbatim referenceText • Vulkan GPU
          </div>
        </div>
        <div className="lg:col-span-6 bg-slate-900/80 border border-slate-800 rounded-lg p-3.5 space-y-2">
          <div className="text-[11px] font-mono text-slate-400 uppercase">
            Whisper Captions Preview (captions.srt)
          </div>
          <pre className="text-[11px] font-mono text-emerald-300 bg-black/70 border border-slate-800 rounded-lg p-2.5 overflow-x-auto leading-relaxed">
{`1
00:00:00,000 --> 00:00:04,100
One million tokens changed how teams analyze entire codebases.`}
          </pre>
        </div>
      </div>
    );
  }

  if (sectionId === 'beat-sync') {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-mono">
          <span className="text-slate-300">librosa Audio Telemetry</span>
          <span className="text-emerald-400 font-bold">124.0 BPM • 60 fps aligned</span>
        </div>
        <div className="flex items-end gap-1 h-10">
          {[35, 80, 45, 65, 95, 40, 75, 50, 90, 42, 68, 88, 44, 72, 92, 38].map((h, i) => (
            <div key={i} className={`flex-1 rounded-sm ${h > 85 ? 'bg-emerald-400' : 'bg-cyan-500/50'}`} style={{ height: `${h}%` }} />
          ))}
        </div>
        <p className="text-[11px] font-mono text-slate-400">
          Downbeats: 0.46s, 2.40s, 4.33s • Saved to .vct/beat_sync/synth_beat_sync.json
        </p>
      </div>
    );
  }

  if (sectionId === 'storyboard') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {SHOTS.map((shot) => (
          <div key={shot.id} className="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden">
            <div className="h-20 bg-gradient-to-br from-slate-900 via-indigo-950/60 to-emerald-950/40 p-2.5 flex flex-col justify-between border-b border-slate-800">
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="px-1.5 py-0.5 rounded bg-black/60 text-emerald-300">{shot.id}</span>
                <span className="text-slate-400">{shot.sec}</span>
              </div>
              <div className="text-[11px] font-mono text-cyan-300 truncate">{shot.tag}</div>
            </div>
            <div className="p-2.5">
              <div className="text-xs font-semibold text-white">{shot.title}</div>
              <div className="text-[10px] font-mono text-emerald-400 mt-0.5">Aspect-aware still ✓</div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (sectionId === 'qa') {
    return (
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-5 bg-slate-900/80 border border-slate-800 rounded-lg p-3 space-y-1.5 text-xs font-mono">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Loudness &amp; Brand Audit</span>
            <span className="text-emerald-400 inline-flex items-center gap-1">
              <Sparkles className="w-3 h-3" /> PASS
            </span>
          </div>
          <div className="text-slate-300">• Mean Loudness: <span className="text-emerald-400">-16.0 LUFS</span></div>
          <div className="text-slate-300">• Brand Spec: <span className="text-emerald-400">1920×1080 @ 60fps ✓</span></div>
        </div>
        <div className="md:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {QA_FRAMES.map((frame) => (
            <div key={frame.id} className="bg-slate-900/80 border border-slate-800 rounded-lg p-2 text-[10px] font-mono">
              <div className="text-cyan-300 font-bold">{frame.id}.png ({frame.ts})</div>
              <div className="text-slate-400 mt-0.5">{frame.note}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return null;
}
