import React, { useState } from 'react';
import {
  Zap,
  FolderGit2,
  Copy,
  Check,
  ChevronDown,
  HelpCircle,
  Terminal,
} from 'lucide-react';
import { FAQ_ITEMS } from '../data/siteContent.js';

function CopyCommandBox({ cmd, copiedText, onCopy }) {
  const isCopied = copiedText === cmd;
  return (
    <button
      type="button"
      onClick={() => onCopy(cmd)}
      className="w-full cursor-pointer group bg-black/90 border border-slate-800 hover:border-emerald-500/50 rounded-lg p-3.5 font-mono text-xs text-slate-300 flex items-center justify-between shadow-inner text-left"
    >
      <div className="flex items-center gap-2 truncate">
        <span className="text-emerald-500 font-bold">$</span>
        <code className="text-slate-200 truncate">{cmd}</code>
      </div>
      <span className="text-slate-400 group-hover:text-emerald-400 flex items-center gap-1 text-xs shrink-0 ml-2">
        {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
        {isCopied ? 'Copied' : 'Copy'}
      </span>
    </button>
  );
}

export default function InstallAndFaqSection({ copiedText, onCopy }) {
  const [installTab, setInstallTab] = useState('npx');
  const [osTab, setOsTab] = useState('windows');
  const [openFaq, setOpenFaq] = useState(0);

  return (
    <>
      <section id="installation" className="py-16 sm:py-24 border-t border-slate-900 bg-slate-950/90">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-10">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Install in 15 Seconds
            </h2>
            <p className="text-slate-400 text-sm sm:text-base mt-2">
              Requires Node.js 22+ and FFmpeg (<code className="text-slate-300">libx264</code>, <code className="text-slate-300">aac</code>, <code className="text-slate-300">subtitles</code>). Optional Python packages (<code className="text-slate-300">faster-whisper</code>, <code className="text-slate-300">librosa</code>, <code className="text-slate-300">yt-dlp</code>, <code className="text-slate-300">opencv-python-headless</code>, <code className="text-slate-300">pillow</code>, <code className="text-slate-300">numpy</code>) and <strong className="text-slate-200">Higgs Audio v3</strong> (<code className="text-slate-300">audio.cpp v0.9.7</code>) unlock rough cuts, neural voiceovers, beat sync, and YouTube research.
            </p>

            <div className="inline-flex bg-slate-900 p-1 rounded-xl border border-slate-800 text-xs font-mono mt-6">
              <button
                type="button"
                onClick={() => setInstallTab('npx')}
                className={`px-4 py-2 rounded-lg font-semibold transition-all flex items-center gap-2 ${
                  installTab === 'npx' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                1-Click npx Installer
              </button>
              <button
                type="button"
                onClick={() => setInstallTab('git')}
                className={`px-4 py-2 rounded-lg font-semibold transition-all flex items-center gap-2 ${
                  installTab === 'git' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                }`}
              >
                <FolderGit2 className="w-3.5 h-3.5" />
                Git Clone (Dev / Pull Updates)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-6 space-y-5">
              {installTab === 'npx' ? (
                <>
                  <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-6 space-y-3">
                    <div className="flex items-center justify-between font-mono text-sm text-white font-bold">
                      <span>1. Global User Install (Recommended)</span>
                      <span className="text-xs text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
                        All Workspaces
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      Installs into <code className="text-slate-300">~/.gemini/config/plugins/video-creation-toolkit</code> and registers MCP tools, skills, rules, and hooks:
                    </p>
                    <CopyCommandBox
                      cmd="npx antigravity-plugin-video-creation-toolkit install"
                      copiedText={copiedText}
                      onCopy={onCopy}
                    />
                  </div>

                  <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-6 space-y-3">
                    <div className="flex items-center justify-between font-mono text-sm text-white font-bold">
                      <span>2. Workspace-Only Install (Optional)</span>
                      <span className="text-xs text-slate-300 bg-slate-800 px-2 py-0.5 rounded">
                        Local Project
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      Scopes installation strictly to the current repo&apos;s <code className="text-slate-300">.gemini/plugins/</code>:
                    </p>
                    <CopyCommandBox
                      cmd="npx antigravity-plugin-video-creation-toolkit install --workspace"
                      copiedText={copiedText}
                      onCopy={onCopy}
                    />
                  </div>
                </>
              ) : (
                <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="font-mono text-sm text-white font-bold">
                    Clone &amp; Link from Source
                  </div>
                  <p className="text-xs text-slate-400">
                    Clone directly from GitHub and run the local CLI installer so <code className="text-slate-300">git pull</code> updates immediately:
                  </p>
                  <CopyCommandBox
                    cmd="git clone https://github.com/Domush/antigravity-plugin-video-creation-toolkit.git && cd antigravity-plugin-video-creation-toolkit && node server.js install"
                    copiedText={copiedText}
                    onCopy={onCopy}
                  />
                  <div className="pt-2 border-t border-slate-800 space-y-2">
                    <div className="text-xs font-mono text-slate-400">Clean Uninstall Anytime</div>
                    <CopyCommandBox
                      cmd="npx antigravity-plugin-video-creation-toolkit uninstall"
                      copiedText={copiedText}
                      onCopy={onCopy}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* OS Runtimes Column */}
            <div className="lg:col-span-6 bg-slate-900/70 border border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 font-mono text-sm text-white font-bold">
                  <Terminal className="w-4 h-4 text-cyan-400" />
                  Optional Media &amp; AI Runtimes
                </div>
                <div className="inline-flex bg-slate-950 p-1 rounded-lg border border-slate-800 text-[11px] font-mono">
                  {[
                    ['windows', 'Windows'],
                    ['macos', 'macOS'],
                    ['linux', 'Linux'],
                  ].map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setOsTab(k)}
                      className={`px-2.5 py-1 rounded ${
                        osTab === k ? 'bg-cyan-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="font-mono text-slate-400 mb-1.5">FFmpeg + ffprobe (Required for probing &amp; QA)</div>
                  <CopyCommandBox
                    cmd={
                      osTab === 'windows'
                        ? 'winget install Gyan.FFmpeg'
                        : osTab === 'macos'
                          ? 'brew install ffmpeg'
                          : 'sudo apt install ffmpeg'
                    }
                    copiedText={copiedText}
                    onCopy={onCopy}
                  />
                </div>
                <div>
                  <div className="font-mono text-slate-400 mb-1.5">Python AI Stack (tools/python/requirements.txt)</div>
                  <CopyCommandBox
                    cmd="pip install faster-whisper librosa yt-dlp opencv-python-headless pillow numpy"
                    copiedText={copiedText}
                    onCopy={onCopy}
                  />
                </div>
                <div>
                  <div className="font-mono text-slate-400 mb-1.5">
                    Local Neural Voiceovers (Higgs Audio v3 • audio.cpp v0.9.7)
                  </div>
                  <CopyCommandBox
                    cmd='vct_voiceover({ action: "setup", quantization: "auto", backend: "auto", projectDir: "." })'
                    copiedText={copiedText}
                    onCopy={onCopy}
                  />
                  <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                    Auto-downloads OS/arch <code className="text-slate-300">audio.cpp v0.9.7</code> binaries &amp; GGUF weights (<code className="text-slate-300">q8_0</code> / <code className="text-slate-300">bf16</code>) with HTTP <code className="text-slate-300">Range</code> <code className="text-slate-300">.part</code> resume, <code className="text-slate-300">vulkan -&gt; cpu</code> fallback, and project-local <code className="text-slate-300">.vct/</code> isolation.
                  </p>
                </div>
                <div>
                  <div className="font-mono text-slate-400 mb-1.5">Motion Engines (HyperFrames / Remotion)</div>
                  <CopyCommandBox
                    cmd="npm install --save-dev hyperframes @remotion/cli remotion"
                    copiedText={copiedText}
                    onCopy={onCopy}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section id="faq" className="py-16 sm:py-24 border-t border-slate-900 bg-slate-950">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-12">
            <div className="inline-flex items-center gap-2 bg-cyan-500/10 text-cyan-300 border border-cyan-500/20 px-3 py-1 rounded-full text-xs font-mono mb-3">
              <HelpCircle className="w-3.5 h-3.5" />
              Frequently Asked Questions
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-white">Answers Before You Render</h2>
          </div>

          <div className="space-y-3">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div
                  key={item.q}
                  className="bg-slate-900/70 border border-slate-800 rounded-xl overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                    aria-expanded={isOpen}
                    className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-slate-900 transition-colors"
                  >
                    <span className="font-semibold text-sm sm:text-base text-white">{item.q}</span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                        isOpen ? 'rotate-180 text-emerald-400' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-sm text-slate-400 leading-relaxed border-t border-slate-800/70 pt-3">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </>
  );
}
