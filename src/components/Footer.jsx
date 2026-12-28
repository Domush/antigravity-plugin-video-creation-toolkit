import React from 'react';
import { ExternalLink, BookOpen, Sparkles } from 'lucide-react';

export default function Footer({ latestVersion = '4.0.0', navigateTo, onOpenWhatsNew, onOpenChangelog }) {
  const openChangelog = () => {
    if (typeof onOpenChangelog === 'function') {
      onOpenChangelog();
    } else if (typeof navigateTo === 'function') {
      navigateTo('changelog');
    }
  };

  const openWhatsNew = () => {
    if (typeof onOpenWhatsNew === 'function') {
      onOpenWhatsNew();
    } else if (typeof navigateTo === 'function') {
      navigateTo('whats-new');
    }
  };

  return (
    <footer className="border-t border-hairline bg-panel/90 dark:bg-[#05080c]/95 py-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div className="flex items-center gap-3">
          <img
            src="./favicon.svg"
            alt="Video Creation Toolkit"
            className="w-8 h-8 rounded-lg"
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display font-bold text-slate-900 dark:text-white text-sm">
                Video Creation Toolkit
              </span>
              <span className="px-2 py-0.5 rounded-full bg-teal-600/10 border border-teal-700/25 font-mono text-[10px] text-teal-800 dark:bg-teal-500/15 dark:border-teal-500/35 dark:text-teal-300 tabular-nums">
                v{latestVersion}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Local-first 5-axis video production toolkit for Google Antigravity App.
            </p>
          </div>
        </div>

        <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-mono text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={openWhatsNew}
            className="inline-flex items-center gap-1.5 text-rose-700 hover:text-rose-900 dark:text-rose-300 dark:hover:text-rose-200 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            What&apos;s New 4.0
          </button>
          <button
            type="button"
            onClick={openChangelog}
            className="inline-flex items-center gap-1.5 hover:text-teal-700 dark:hover:text-teal-300 transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5" />
            Changelog
          </button>
          <a
            href="https://github.com/Domush/antigravity-plugin-video-creation-toolkit"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            GitHub
            <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href="https://www.npmjs.com/package/antigravity-plugin-video-creation-toolkit"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            npm
            <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href="https://github.com/Domush/antigravity-plugin-video-creation-toolkit#readme"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            Docs
            <ExternalLink className="w-3 h-3" />
          </a>
        </nav>
      </div>
    </footer>
  );
}
