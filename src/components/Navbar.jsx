import React, { useState, useRef, useEffect } from 'react';
import { Menu, X, ExternalLink, Download, BookOpen } from 'lucide-react';

export default function Navbar({ currentPage, latestVersion, navigateTo }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const scrollTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  const navLinkClass =
    'hover:text-emerald-400 transition-colors duration-150 cursor-pointer';

  const handleSectionClick = (sectionId) => {
    setMobileOpen(false);
    if (currentPage !== 'home') {
      navigateTo('home');
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
      }
      scrollTimerRef.current = setTimeout(() => {
        const el = document.getElementById(sectionId);
        if (el) el.scrollIntoView({ behavior: 'smooth' });
        scrollTimerRef.current = null;
      }, 60);
      return;
    }
    const el = document.getElementById(sectionId);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-50 backdrop-blur-md bg-slate-950/80 border-b border-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => navigateTo('home')}
          className="flex items-center gap-2.5 text-left group shrink-0"
        >
          <img
            src="./favicon.svg"
            alt="Video Creation Toolkit icon"
            className="w-8 h-8 rounded-lg"
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-white text-sm sm:text-base tracking-tight group-hover:text-emerald-400 transition-colors">
                Video Creation Toolkit
              </span>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                v{latestVersion}
              </span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 hidden sm:block">
              for Google Antigravity App
            </div>
          </div>
        </button>

        <nav className="hidden md:flex items-center gap-4 lg:gap-5 text-sm font-medium text-slate-300">
          <button type="button" onClick={() => handleSectionClick('examples')} className={navLinkClass}>
            Examples
          </button>
          <button type="button" onClick={() => handleSectionClick('studio')} className={navLinkClass}>
            Studio UI
          </button>
          <button type="button" onClick={() => handleSectionClick('router')} className={navLinkClass}>
            Engine Router
          </button>
          <button type="button" onClick={() => handleSectionClick('how-it-works')} className={navLinkClass}>
            Pipeline
          </button>
          <button type="button" onClick={() => handleSectionClick('mcp-tools')} className={navLinkClass}>
            12 MCP Tools
          </button>
          <button type="button" onClick={() => handleSectionClick('installation')} className={navLinkClass}>
            Install
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              navigateTo('changelog');
            }}
            className={`flex items-center gap-1.5 transition-colors ${
              currentPage === 'changelog' ? 'text-emerald-400 font-semibold' : 'hover:text-emerald-400'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Changelog
          </button>
        </nav>

        <div className="flex items-center gap-2.5">
          <a
            href="https://github.com/Domush/antigravity-plugin-video-creation-toolkit"
            target="_blank"
            rel="noreferrer"
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900/80 hover:border-slate-500 text-xs font-mono text-slate-300 hover:text-white transition-colors"
          >
            GitHub
            <ExternalLink className="w-3 h-3" />
          </a>
          <button
            type="button"
            onClick={() => handleSectionClick('installation')}
            className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold px-3.5 py-1.5 rounded-lg text-xs sm:text-sm flex items-center gap-1.5 transition-all shadow-sm"
          >
            <Download className="w-3.5 h-3.5" />
            Install
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="md:hidden p-2 rounded-lg border border-slate-800 text-slate-300 hover:text-white"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-slate-800 bg-slate-950/95 px-4 py-4 space-y-2 text-sm text-slate-300">
          {[
            ['examples', 'Examples & How to Use'],
            ['studio', 'Studio UI'],
            ['router', 'Engine Router'],
            ['how-it-works', 'Pipeline & Skills'],
            ['mcp-tools', '12 MCP Tools'],
            ['installation', 'Install & FAQ'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => handleSectionClick(id)}
              className="block w-full text-left py-2 px-3 rounded-lg hover:bg-slate-900 hover:text-emerald-400"
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              navigateTo('changelog');
            }}
            className="block w-full text-left py-2 px-3 rounded-lg hover:bg-slate-900 hover:text-emerald-400"
          >
            Changelog (v{latestVersion})
          </button>
        </div>
      )}
    </header>
  );
}
