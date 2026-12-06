import React from 'react';
import { ExternalLink } from 'lucide-react';

export default function Footer({ latestVersion, navigateTo }) {
  return (
    <footer className="border-t border-slate-900 bg-black/60 py-12 text-xs text-slate-400">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-3">
          <img src="./favicon.svg" alt="VCT logo" className="w-7 h-7 rounded-md" />
          <div>
            <div className="font-semibold text-slate-200">
              Antigravity Video Creation Toolkit <span className="font-mono text-emerald-400">v{latestVersion}</span>
            </div>
            <div className="text-slate-500">
              MIT License © Phillip Webber • Native plugin for Google Antigravity App
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 font-mono">
          <button
            type="button"
            onClick={() => navigateTo('changelog')}
            className="hover:text-emerald-400 transition-colors"
          >
            Changelog
          </button>
          <a
            href="https://www.npmjs.com/package/antigravity-plugin-video-creation-toolkit"
            target="_blank"
            rel="noreferrer"
            className="hover:text-emerald-400 transition-colors inline-flex items-center gap-1"
          >
            npm <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href="https://github.com/Domush/antigravity-plugin-video-creation-toolkit"
            target="_blank"
            rel="noreferrer"
            className="hover:text-emerald-400 transition-colors inline-flex items-center gap-1"
          >
            GitHub <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href="https://github.com/Domush/antigravity-plugin-video-creation-toolkit/issues"
            target="_blank"
            rel="noreferrer"
            className="hover:text-emerald-400 transition-colors inline-flex items-center gap-1"
          >
            Issues <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    </footer>
  );
}
