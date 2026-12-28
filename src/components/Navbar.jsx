import React, { useState, useRef, useEffect } from 'react';
import { Menu, X, ExternalLink, Download, BookOpen, Sparkles, Sun, Moon } from 'lucide-react';
import { BUNDLED_VERSION } from '../data/siteContent.js';

const NAV_ITEMS = Object.freeze([
  { id: 'five-axis', label: '5-Axis' },
  { id: 'series', label: 'Series' },
  { id: 'mediums', label: 'Mediums' },
  { id: 'studio', label: 'Studio' },
  { id: 'router', label: 'Router' },
  { id: 'mcp-tools', label: 'Tools' },
]);

function VctMark() {
  return (
    <svg
      viewBox="0 0 36 36"
      width="32"
      height="32"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2" y="2" width="32" height="32" rx="9" fill="#0d121a" stroke="#2dd4bf" strokeOpacity="0.45" strokeWidth="1.5" />
      <rect x="7" y="8" width="22" height="15" rx="3" fill="#131a26" stroke="#38bdf8" strokeOpacity="0.7" strokeWidth="1.25" />
      <rect x="9" y="10.5" width="1.8" height="2" rx="0.5" fill="#2dd4bf" opacity="0.8" />
      <rect x="9" y="14.5" width="1.8" height="2" rx="0.5" fill="#8b5cf6" opacity="0.8" />
      <rect x="9" y="18.5" width="1.8" height="2" rx="0.5" fill="#f59e0b" opacity="0.8" />
      <rect x="25.2" y="10.5" width="1.8" height="2" rx="0.5" fill="#2dd4bf" opacity="0.8" />
      <rect x="25.2" y="14.5" width="1.8" height="2" rx="0.5" fill="#8b5cf6" opacity="0.8" />
      <rect x="25.2" y="18.5" width="1.8" height="2" rx="0.5" fill="#f59e0b" opacity="0.8" />
      <path d="M15.5 11.7 L22 15.5 L15.5 19.3 Z" fill="#f8fafc" />
      <rect x="7.5" y="25.5" width="8.5" height="2.2" rx="1.1" fill="#2dd4bf" />
      <rect x="17.5" y="25.5" width="11" height="2.2" rx="1.1" fill="#8b5cf6" />
      <line x1="18.5" y1="24" x2="18.5" y2="29.5" stroke="#f8fafc" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export default function Navbar({
  currentPage = 'home',
  latestVersion = BUNDLED_VERSION,
  navigateTo,
  theme = 'dark',
  onToggleTheme,
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const scrollTimerRef = useRef(null);
  const menuToggleRef = useRef(null);
  const isLight = theme === 'light';

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileOpen(false);
        if (menuToggleRef.current) {
          menuToggleRef.current.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  const handleSectionClick = (sectionId) => {
    setMobileOpen(false);
    if (currentPage !== 'home' && typeof navigateTo === 'function') {
      navigateTo('home');
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
      }
      scrollTimerRef.current = setTimeout(() => {
        const target = document.getElementById(sectionId);
        if (target) target.scrollIntoView({ behavior: 'smooth' });
        scrollTimerRef.current = null;
      }, 70);
      return;
    }
    const target = document.getElementById(sectionId);
    if (target) target.scrollIntoView({ behavior: 'smooth' });
  };

  const handleChangelogClick = () => {
    setMobileOpen(false);
    if (typeof navigateTo === 'function') {
      navigateTo('changelog');
    }
  };

  const handleWhatsNewClick = () => {
    setMobileOpen(false);
    if (typeof navigateTo === 'function') {
      navigateTo('whats-new');
    }
  };

  const handleBrandClick = () => {
    setMobileOpen(false);
    if (typeof navigateTo === 'function') {
      navigateTo('home');
    }
  };

  const navLinkClass =
    'px-2 py-1.5 rounded-md text-xs xl:text-sm font-medium text-slate-700 hover:text-teal-700 hover:bg-elevated dark:text-slate-300 dark:hover:text-teal-300 dark:hover:bg-elevated/70 transition-colors duration-150 whitespace-nowrap';

  return (
    <header className="sticky top-0 z-50 border-b border-hairline bg-obsidian/90 dark:bg-obsidian/85 backdrop-blur-xl">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-3">
        <button
          type="button"
          onClick={handleBrandClick}
          className="flex items-center gap-2 sm:gap-2.5 text-left group shrink-0 rounded-lg focus-visible:outline-teal"
        >
          <VctMark />
          <div className="leading-tight">
            <div className="flex items-center gap-2">
              <span className="font-display font-semibold text-slate-900 dark:text-slate-100 text-[13px] sm:text-[15px] tracking-tight group-hover:text-teal-700 dark:group-hover:text-teal-300 transition-colors">
                Video Creation Toolkit
              </span>
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums bg-teal-600/10 text-teal-800 border border-teal-700/25 dark:bg-teal-400/10 dark:text-teal-300 dark:border-teal-400/30">
                <span className="w-1.5 h-1.5 rounded-full bg-teal-700 dark:bg-teal-400 animate-pulse-soft" aria-hidden="true" />
                v{latestVersion}
              </span>
            </div>
            <div className="hidden sm:block text-[11px] font-mono text-slate-600 dark:text-slate-400">
              Google Antigravity Console
            </div>
          </div>
        </button>

        <nav
          aria-label="Primary navigation"
          className="hidden lg:flex items-center gap-1"
        >
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSectionClick(item.id)}
              className={navLinkClass}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={handleWhatsNewClick}
            aria-current={currentPage === 'whats-new' ? 'page' : undefined}
            className={`px-2 py-1.5 rounded-md text-xs xl:text-sm font-medium flex items-center gap-1 whitespace-nowrap transition-colors duration-150 ${
              currentPage === 'whats-new'
                ? 'text-rose-800 bg-rose-600/10 border border-rose-700/30 dark:text-rose-200 dark:bg-rose-500/15 dark:border-rose-400/35'
                : 'text-rose-800 hover:bg-rose-600/10 dark:text-rose-300 dark:hover:bg-rose-500/15'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            4.0 New
          </button>
          <button
            type="button"
            onClick={handleChangelogClick}
            aria-current={currentPage === 'changelog' ? 'page' : undefined}
            className={`px-2 py-1.5 rounded-md text-xs xl:text-sm font-medium flex items-center gap-1 whitespace-nowrap transition-colors duration-150 ${
              currentPage === 'changelog'
                ? 'text-teal-800 bg-teal-600/10 border border-teal-700/25 dark:text-teal-300 dark:bg-teal-400/10 dark:border-teal-400/25'
                : 'text-slate-700 hover:text-teal-700 hover:bg-elevated dark:text-slate-300 dark:hover:text-teal-300 dark:hover:bg-elevated/70'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Changelog
          </button>
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <a
            href="https://github.com/Domush/antigravity-plugin-video-creation-toolkit"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-hairline bg-panel/90 hover:border-slate-400 dark:hover:border-slate-500 text-xs font-mono text-slate-700 hover:text-slate-900 dark:text-slate-200 dark:hover:text-white transition-colors whitespace-nowrap"
          >
            GitHub
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={() => handleSectionClick('installation')}
            className="bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-400 dark:hover:bg-teal-300 dark:text-[#07090d] font-semibold px-2.5 sm:px-3 py-1.5 rounded-lg text-xs sm:text-sm inline-flex items-center gap-1.5 transition-colors shadow-glow-teal whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Install
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
            aria-pressed={isLight}
            title={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
            className="p-2 rounded-lg border border-hairline bg-panel/90 text-slate-700 hover:text-slate-900 hover:border-slate-400 dark:text-slate-200 dark:hover:text-white dark:hover:border-slate-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal"
          >
            {isLight ? (
              <Moon className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <Sun className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" />
            )}
          </button>
          <button
            ref={menuToggleRef}
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="lg:hidden p-2 rounded-lg border border-hairline bg-panel/90 text-slate-700 hover:text-slate-900 hover:border-slate-400 dark:bg-panel/80 dark:text-slate-200 dark:hover:text-white dark:hover:border-slate-500 transition-colors"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav-menu"
          >
            {mobileOpen ? <X className="w-4 h-4" aria-hidden="true" /> : <Menu className="w-4 h-4" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          id="mobile-nav-menu"
          aria-label="Mobile navigation"
          className="lg:hidden border-t border-hairline bg-obsidian/95 backdrop-blur-xl px-4 py-3 space-y-1"
        >
          <div className="sm:hidden pb-2 mb-2 border-b border-hairline flex items-center justify-between text-xs font-mono text-slate-600 dark:text-slate-400">
            <span>Google Antigravity Console</span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-teal-600/10 text-teal-800 border border-teal-700/25 dark:bg-teal-400/10 dark:text-teal-300 dark:border-teal-400/30 tabular-nums">
              <span className="w-1.5 h-1.5 rounded-full bg-teal-700 dark:bg-teal-400" aria-hidden="true" />
              v{latestVersion}
            </span>
          </div>
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSectionClick(item.id)}
              className="block w-full text-left py-2 px-3 rounded-lg text-sm font-medium text-slate-800 hover:bg-elevated hover:text-teal-700 dark:text-slate-200 dark:hover:bg-elevated dark:hover:text-teal-300 transition-colors"
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={handleWhatsNewClick}
            className={`w-full text-left py-2 px-3 rounded-lg text-sm font-medium flex items-center gap-2 transition-colors ${
              currentPage === 'whats-new'
                ? 'bg-rose-600/10 text-rose-800 dark:bg-rose-500/15 dark:text-rose-200'
                : 'text-rose-800 hover:bg-rose-600/10 dark:text-rose-300 dark:hover:bg-rose-500/15'
            }`}
          >
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            What&apos;s New in 4.0
          </button>
          <button
            type="button"
            onClick={handleChangelogClick}
            className={`w-full text-left py-2 px-3 rounded-lg text-sm font-medium flex items-center gap-2 transition-colors ${
              currentPage === 'changelog'
                ? 'bg-teal-600/10 text-teal-800 dark:bg-teal-400/10 dark:text-teal-300'
                : 'text-slate-800 hover:bg-elevated hover:text-teal-700 dark:text-slate-200 dark:hover:bg-elevated dark:hover:text-teal-300'
            }`}
          >
            <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
            Changelog (v{latestVersion})
          </button>
          <a
            href="https://github.com/Domush/antigravity-plugin-video-creation-toolkit"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between py-2 px-3 rounded-lg text-sm font-mono text-slate-700 hover:bg-elevated hover:text-slate-900 dark:text-slate-300 dark:hover:bg-elevated dark:hover:text-white transition-colors"
          >
            <span>GitHub Repository</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </nav>
      )}
    </header>
  );
}
