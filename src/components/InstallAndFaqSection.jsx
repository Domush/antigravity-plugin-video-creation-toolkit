import React, { useState } from 'react';
import {
  Download,
  Terminal,
  Copy,
  Check,
  ChevronDown,
  HelpCircle,
  CheckCircle2,
  Circle,
} from 'lucide-react';
import { FAQ_ITEMS } from '../data/siteContent.js';

const INSTALL_COMMANDS = [
  {
    id: 'global',
    label: 'Global Plugin Install (Recommended)',
    cmd: 'npx antigravity-plugin-video-creation-toolkit install',
    note: 'Installs all 10 consolidated MCP tools, 6 skills, PreToolUse hook, and Video Creation Studio sidecar globally.',
  },
  {
    id: 'update',
    label: 'Upgrade Existing Install',
    cmd: 'npx antigravity-plugin-video-creation-toolkit@latest install',
    note: 'Updates safely to v4.0.0; existing .vct/ workspaces auto-migrate into .vct/series/default/videos/default/.',
  },
  {
    id: 'workspace',
    label: 'Quick Workspace Doctor Check',
    cmd: 'vct doctor --json',
    note: 'Probes Node 22+, FFmpeg, Python (Whisper/librosa/OpenCV), Chrome, HyperFrames, audio.cpp, and Blender.',
  },
];

const PREREQUISITES = [
  { name: 'Node.js 22+', required: true, role: 'MCP server, Studio sidecar, CLI & HyperFrames runner' },
  { name: 'Google Antigravity App', required: true, role: 'Host agent runtime, skills & Studio sidecar panel' },
  { name: 'FFmpeg (libx264 / aac / subtitles)', required: true, role: 'Rough cuts, beat-locked montages, loudness mastering & muxing' },
  { name: 'Chrome / Edge (headless)', required: true, role: 'Deterministic HyperFrames HTML/Canvas/WebGL/WebGPU capture' },
  { name: 'Python 3.10+ (Whisper / librosa / cv2)', required: false, role: 'Local speech transcription, beat sync & QA frame checks' },
  { name: 'Higgs Audio v3 (audio.cpp)', required: false, role: 'Local neural voiceover & zero-shot cloning (auto-setup available)' },
  { name: 'Blender CLI (Cycles PBR)', required: false, role: 'Photoreal 3D turntables & exploded hardware CGI' },
];

export default function InstallAndFaqSection({ copiedText = '', onCopy }) {
  const [openFaq, setOpenFaq] = useState(0);

  const handleCopy = (cmd) => {
    if (typeof onCopy === 'function') {
      onCopy(cmd);
    }
  };

  return (
    <section id="installation" className="py-16 sm:py-24 border-t border-hairline">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-14">
        <div className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-teal-700/25 bg-teal-600/10 text-teal-800 dark:border-teal-500/30 dark:bg-teal-500/10 dark:text-teal-300 font-mono text-xs">
            <Download className="w-3.5 h-3.5" />
            Install Once · Local-First Runtime
          </div>
          <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            Installation, Prerequisites &amp; FAQ
          </h2>
          <p className="text-slate-700 dark:text-slate-400 text-sm sm:text-base leading-relaxed">
            Run one command to install v4.0.0 into Google Antigravity App. No cloud subscriptions or API keys required for local rendering, voiceovers, mastering, or transcription.
          </p>
        </div>

        {/* Install Commands + CLI Snippet */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-3">
            {INSTALL_COMMANDS.map((item) => {
              const isCopied = copiedText === item.cmd;
              return (
                <div key={item.id} className="glass-panel rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-display font-semibold text-slate-900 dark:text-white">
                      {item.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.cmd)}
                      aria-label={`Copy command: ${item.cmd}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 bg-elevated hover:border-teal-700/40 text-slate-700 hover:text-teal-800 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-teal-400/50 text-[11px] font-mono dark:text-slate-300 dark:hover:text-teal-200 transition-colors"
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {isCopied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="rounded-xl bg-elevated/90 border border-slate-200 dark:bg-[#06090e] dark:border-slate-800 px-3.5 py-2.5 font-mono text-xs text-teal-800 dark:text-teal-300 flex items-center gap-2 overflow-x-auto">
                    <Terminal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <code className="whitespace-nowrap">{item.cmd}</code>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{item.note}</p>
                </div>
              );
            })}
          </div>

          {/* Prerequisite Matrix */}
          <div className="lg:col-span-5 glass-panel-elevated rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-hairline dark:border-slate-800 bg-elevated/70 dark:bg-[#090d14] flex items-center justify-between">
              <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                Prerequisite Matrix
              </h3>
              <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400">Probed by vct_system(doctor)</span>
            </div>
            <div className="divide-y divide-hairline dark:divide-slate-800/75">
              {PREREQUISITES.map((req) => (
                <div key={req.name} className="px-4 py-3 flex items-start gap-2.5">
                  {req.required ? (
                    <CheckCircle2 className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {req.name}
                      </span>
                      <span
                        className={`font-mono text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${
                          req.required
                            ? 'bg-teal-600/10 border-teal-700/25 text-teal-800 dark:bg-teal-500/15 dark:border-teal-500/30 dark:text-teal-300'
                            : 'bg-slate-200/80 border-slate-300 text-slate-700 dark:bg-slate-800/80 dark:border-slate-700 dark:text-slate-400'
                        }`}
                      >
                        {req.required ? 'Core' : 'Optional'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug mt-0.5">
                      {req.role}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Accessible Accordion FAQ */}
        <div className="space-y-4">
          <h3 className="text-2xl font-display font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <HelpCircle className="w-5 h-5 text-sky-700 dark:text-sky-400" />
            Frequently Asked Questions
          </h3>
          <div className="space-y-2.5">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              const panelId = `faq-panel-${idx}`;
              const btnId = `faq-btn-${idx}`;
              return (
                <div key={item.q} className="glass-panel rounded-xl overflow-hidden">
                  <button
                    id={btnId}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                    className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-elevated/60 dark:hover:bg-slate-900/50 transition-colors"
                  >
                    <span className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                      {item.q}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 transition-transform duration-200 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div
                      id={panelId}
                      role="region"
                      aria-labelledby={btnId}
                      className="px-5 pb-4 pt-2 border-t border-hairline dark:border-slate-800/70 text-sm text-slate-700 dark:text-slate-300 leading-relaxed"
                    >
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
