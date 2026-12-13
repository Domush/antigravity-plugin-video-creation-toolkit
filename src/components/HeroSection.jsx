import React from 'react';
import {
  Zap,
  BookOpen,
  ExternalLink,
  Copy,
  Check,
  Film,
  Layers,
  Lock,
  Cpu,
  PlayCircle,
  MessageSquare,
} from 'lucide-react';

export default function HeroSection({ latestVersion, navigateTo, copiedText, onCopy }) {
  const installCmd = 'npx antigravity-plugin-video-creation-toolkit install';
  const samplePrompt =
    'Make a 15s 16:9 60fps indie game teaser synced to trailer_synth.wav with retro CRT pixel effects.';
  const isCopied = copiedText === installCmd;
  const isPromptCopied = copiedText === samplePrompt;

  return (
    <section className="relative overflow-hidden pt-12 pb-20 sm:pt-20 sm:pb-24">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(16,185,129,0.12),transparent_55%)] pointer-events-none" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_20%,_rgba(34,211,238,0.10),transparent_45%)] pointer-events-none" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative">
        <div className="text-center max-w-4xl mx-auto space-y-6">
          <div className="inline-flex items-center gap-2 bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 px-3.5 py-1 rounded-full text-xs font-mono">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>v{latestVersion} • Local-First AI Video Pipeline for Google Antigravity</span>
          </div>

          <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight text-white leading-[1.08]">
            Studio-Grade AI Video.{' '}
            <span className="bg-gradient-to-r from-emerald-400 via-cyan-400 to-indigo-400 bg-clip-text text-transparent">
              Code-Driven &amp; Brand-Locked.
            </span>
          </h1>

          <p className="text-base sm:text-xl text-slate-400 max-w-3xl mx-auto leading-relaxed">
            Install once, then{' '}
            <strong className="text-slate-200">chat in plain English inside any Antigravity workspace</strong>{' '}
            — with project-local <code className="text-emerald-300 text-sm">.vct/</code> isolation and detached async workers. Research YouTube outliers, lock your brand, write timed scripts, synthesize{' '}
            <strong className="text-slate-200">Higgs Audio v3</strong> voiceovers with zero-shot cloning, rough-cut speech with Whisper, beat-sync with librosa, and render across{' '}
            <strong className="text-slate-200">3 focused local engines</strong> and{' '}
            <strong className="text-slate-200">29 curated presets</strong>, verified via Studio Media Approval and storyboard contact sheets.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-3">
            <a
              href="#router"
              className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold px-6 py-3 rounded-xl flex items-center gap-2 shadow-lg hover:shadow-emerald-500/20 transition-all text-sm sm:text-base"
            >
              <Zap className="w-5 h-5 text-slate-950 fill-slate-950" />
              Try Engine Router
            </a>

            <a
              href="#examples"
              className="bg-slate-900 hover:bg-slate-800 border border-emerald-500/40 text-emerald-300 font-semibold px-6 py-3 rounded-xl flex items-center gap-2 transition-all text-sm sm:text-base"
            >
              <PlayCircle className="w-5 h-5 text-emerald-400" />
              How to Use &amp; 4 Examples
            </a>

            <button
              type="button"
              onClick={() => navigateTo('changelog')}
              className="bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold px-5 py-3 rounded-xl flex items-center gap-2 transition-all text-sm sm:text-base"
            >
              <BookOpen className="w-5 h-5 text-cyan-400" />
              Changelog (v{latestVersion})
            </button>

            <a
              href="https://github.com/Domush/antigravity-plugin-video-creation-toolkit"
              target="_blank"
              rel="noreferrer"
              className="bg-transparent hover:bg-slate-900/80 border border-slate-800 text-slate-300 hover:text-white px-5 py-3 rounded-xl flex items-center gap-2 transition-all text-sm"
            >
              <ExternalLink className="w-4 h-4" />
              GitHub
            </a>
          </div>

          <div className="pt-2 max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-3 text-left">
            <div>
              <button
                type="button"
                onClick={() => onCopy(installCmd)}
                aria-label={
                  isCopied
                    ? 'Install command copied to clipboard'
                    : `Copy install command: ${installCmd}`
                }
                className="w-full cursor-pointer group bg-black/80 border border-slate-800 hover:border-emerald-500/50 rounded-lg p-3 px-4 font-mono text-xs text-slate-300 flex items-center justify-between transition-colors shadow-inner"
              >
                <div className="flex items-center gap-2 truncate">
                  <span className="text-emerald-500 font-bold">$</span>
                  <span className="text-slate-200 truncate">{installCmd}</span>
                </div>
                <span className="text-slate-400 group-hover:text-emerald-400 flex items-center gap-1 text-xs shrink-0 ml-2">
                  {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {isCopied ? 'Copied' : 'Copy'}
                </span>
              </button>
              <p className="text-[11px] text-slate-500 mt-1.5 font-mono text-center md:text-left">
                1. Global install into <code className="text-slate-400">~/.gemini/config/plugins/video-creation-toolkit</code>
              </p>
            </div>

            <div>
              <button
                type="button"
                onClick={() => onCopy(samplePrompt)}
                aria-label={
                  isPromptCopied
                    ? 'Sample prompt copied to clipboard'
                    : `Copy sample prompt: ${samplePrompt}`
                }
                className="w-full cursor-pointer group bg-black/80 border border-slate-800 hover:border-cyan-500/50 rounded-lg p-3 px-4 font-mono text-xs text-slate-300 flex items-center justify-between transition-colors shadow-inner"
              >
                <div className="flex items-center gap-2 truncate">
                  <MessageSquare className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <span className="text-slate-200 truncate">&ldquo;{samplePrompt}&rdquo;</span>
                </div>
                <span className="text-slate-400 group-hover:text-cyan-400 flex items-center gap-1 text-xs shrink-0 ml-2">
                  {isPromptCopied ? <Check className="w-3.5 h-3.5 text-cyan-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {isPromptCopied ? 'Copied' : 'Try prompt'}
                </span>
              </button>
              <p className="text-[11px] text-slate-500 mt-1.5 font-mono text-center md:text-left">
                2. Open any folder in Antigravity &amp; paste a plain-English prompt
              </p>
            </div>
          </div>
        </div>

        {/* Metrics Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-14 max-w-5xl mx-auto">
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 backdrop-blur-sm hover:border-emerald-500/50 transition-colors">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono text-slate-400 uppercase tracking-wider">MCP Surface</span>
              <Cpu className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-3xl font-extrabold text-white">14 Tools</div>
            <p className="text-xs text-slate-400 mt-1">7 async-capable workers, projectDir isolation &amp; QA</p>
          </div>

          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 backdrop-blur-sm hover:border-emerald-500/50 transition-colors">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono text-slate-400 uppercase tracking-wider">Render Engines</span>
              <Film className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="text-3xl font-extrabold text-white">3 Engines</div>
            <p className="text-xs text-slate-400 mt-1">HyperFrames (HTML/Canvas/WebGL), FFmpeg, Blender</p>
          </div>

          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 backdrop-blur-sm hover:border-emerald-500/50 transition-colors">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono text-slate-400 uppercase tracking-wider">Studio &amp; Presets</span>
              <Layers className="w-4 h-4 text-indigo-400" />
            </div>
            <div className="text-3xl font-extrabold text-white">29 Presets</div>
            <p className="text-xs text-slate-400 mt-1">11-panel Studio sidebar, Media Approval &amp; 9 Gates</p>
          </div>

          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 backdrop-blur-sm hover:border-emerald-500/50 transition-colors">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono text-slate-400 uppercase tracking-wider">Cloud Lock-In</span>
              <Lock className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-3xl font-extrabold text-white">0 APIs</div>
            <p className="text-xs text-slate-400 mt-1">Higgs Audio v3, Whisper &amp; optional JianYing export</p>
          </div>
        </div>
      </div>
    </section>
  );
}
