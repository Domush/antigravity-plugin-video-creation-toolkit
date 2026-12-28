import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import Navbar from './components/Navbar.jsx';
import HeroSection from './components/HeroSection.jsx';
import FiveAxisSection from './components/FiveAxisSection.jsx';
import SeriesLibrarySection from './components/SeriesLibrarySection.jsx';
import MediumCatalogSection from './components/MediumCatalogSection.jsx';
import ThemeAndFontSection from './components/ThemeAndFontSection.jsx';
import StudioPreviewSection from './components/StudioPreviewSection.jsx';
import RouterPlayground from './components/RouterPlayground.jsx';
import PipelineAndSkillsSection from './components/PipelineAndSkillsSection.jsx';
import WorkflowWalkthroughSection from './components/WorkflowWalkthroughSection.jsx';
import McpToolsSection from './components/McpToolsSection.jsx';
import InstallAndFaqSection from './components/InstallAndFaqSection.jsx';
import WhatsNewSection from './components/WhatsNewSection.jsx';
import Footer from './components/Footer.jsx';

const ChangelogView = lazy(() => import('./components/ChangelogView.jsx'));
const WhatsNewView = lazy(() => import('./components/WhatsNewView.jsx'));
import liveFallback from './data/liveFallback.json';
import { BUNDLED_CHANGELOG, BUNDLED_VERSION } from './data/siteContent.js';
import { compareSemver, parseMarkdownToChangelog, pickHighestVersion } from './utils/changelog.js';

const NPM_LATEST_URL =
  'https://registry.npmjs.org/antigravity-plugin-video-creation-toolkit/latest';
const MAIN_PKG_URL =
  'https://raw.githubusercontent.com/Domush/antigravity-plugin-video-creation-toolkit/main/package.json';
const MAIN_CHANGELOG_URL =
  'https://raw.githubusercontent.com/Domush/antigravity-plugin-video-creation-toolkit/main/CHANGELOG.md';
const FETCH_TIMEOUT_MS = 6000;
const THEME_STORAGE_KEY = 'vct-theme';

function getInitialTheme() {
  if (typeof window === 'undefined') {
    return 'dark';
  }
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
  } catch (err) {
    console.warn('Unable to read saved theme preference from localStorage.', err);
  }
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

const FALLBACK_CHANGELOG =
  Array.isArray(liveFallback?.changelog) && liveFallback.changelog.length > 0
    ? liveFallback.changelog
    : BUNDLED_CHANGELOG;
const FALLBACK_VERSION =
  pickHighestVersion(
    liveFallback?.version,
    BUNDLED_VERSION,
    FALLBACK_CHANGELOG?.[0]?.version
  ) || BUNDLED_VERSION;

function resolvePageFromHash() {
  const hash = window.location.hash;
  if (hash === '#changelog') return 'changelog';
  if (hash === '#whats-new') return 'whats-new';
  return 'home';
}

export default function App() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [currentPage, setCurrentPage] = useState(resolvePageFromHash);
  const [copiedText, setCopiedText] = useState('');
  const [changelogData, setChangelogData] = useState(FALLBACK_CHANGELOG);
  const [latestVersion, setLatestVersion] = useState(FALLBACK_VERSION);
  const [loadingChangelog, setLoadingChangelog] = useState(false);
  const [changelogSource, setChangelogSource] = useState('Bundled Fallback');
  const copyTimerRef = useRef(null);

  const navigateTo = useCallback((page) => {
    setCurrentPage(page);
    if (page === 'changelog' || page === 'whats-new') {
      window.location.hash = page;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#07090d' : '#f8fafc');
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (err) {
      console.warn('Unable to persist theme preference to localStorage.', err);
    }
  }, [theme]);

  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      if (event.newValue === 'light' || event.newValue === 'dark') {
        setTheme(event.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  useEffect(() => {
    const onHash = () => {
      setCurrentPage(resolvePageFromHash());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controllers = [];
    const timerIds = [];

    function fetchWithTimeout(url, parseBody) {
      const controller = new AbortController();
      controllers.push(controller);
      const timerId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      timerIds.push(timerId);

      return fetch(url, { signal: controller.signal })
        .then(async (res) => {
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} fetching ${url}`);
          }
          return parseBody(res);
        })
        .finally(() => {
          clearTimeout(timerId);
        });
    }

    async function hydrateLiveMeta() {
      setLoadingChangelog(true);
      try {
        const [npmResult, mainPkgResult, changelogResult] = await Promise.allSettled([
          fetchWithTimeout(NPM_LATEST_URL, (res) => res.json()),
          fetchWithTimeout(MAIN_PKG_URL, (res) => res.json()),
          fetchWithTimeout(MAIN_CHANGELOG_URL, (res) => res.text()),
        ]);

        if (cancelled) return;

        const npmPkg = npmResult.status === 'fulfilled' ? npmResult.value : null;
        const mainPkg = mainPkgResult.status === 'fulfilled' ? mainPkgResult.value : null;
        const mdText = changelogResult.status === 'fulfilled' ? changelogResult.value : '';

        let parsedChangelog = null;
        if (typeof mdText === 'string' && mdText.trim().length > 0) {
          parsedChangelog = parseMarkdownToChangelog(mdText);
          const fallbackTopVersion = FALLBACK_CHANGELOG[0]?.version || FALLBACK_VERSION;
          if (
            parsedChangelog.length > 0 &&
            compareSemver(parsedChangelog[0]?.version, fallbackTopVersion) >= 0
          ) {
            setChangelogData(parsedChangelog);
            setChangelogSource('GitHub Live CHANGELOG.md');
          } else {
            setChangelogData(FALLBACK_CHANGELOG);
            setChangelogSource('Bundled Fallback');
          }
        }

        const bestVersion = pickHighestVersion(
          FALLBACK_VERSION,
          npmPkg?.version,
          mainPkg?.version,
          parsedChangelog?.[0]?.version
        );
        if (bestVersion) {
          setLatestVersion(bestVersion);
        }
      } finally {
        if (!cancelled) {
          setLoadingChangelog(false);
        }
      }
    }

    hydrateLiveMeta();

    return () => {
      cancelled = true;
      for (const timerId of timerIds) {
        clearTimeout(timerId);
      }
      for (const controller of controllers) {
        controller.abort();
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async (text) => {
    if (typeof text !== 'string' || !text) {
      return;
    }

    let copied = false;
    if (navigator?.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch (err) {
        console.warn('Clipboard API writeText failed; falling back to execCommand copy.', err);
      }
    }

    if (!copied && typeof document !== 'undefined' && document.body) {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        copied = Boolean(document.execCommand('copy'));
      } catch (err) {
        console.warn('Fallback execCommand copy threw an error.', err);
        copied = false;
      } finally {
        document.body.removeChild(textarea);
      }
    }

    if (!copied) {
      console.warn('Unable to copy text to clipboard in this browser context.');
      return;
    }

    setCopiedText(text);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopiedText((prev) => (prev === text ? '' : prev));
      copyTimerRef.current = null;
    }, 1800);
  }, []);

  return (
    <div className="min-h-screen control-grid-bg film-grain-overlay text-ink-primary flex flex-col overflow-x-clip">
      <Navbar
        currentPage={currentPage}
        latestVersion={latestVersion}
        navigateTo={navigateTo}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      <main className="flex-1 relative z-10">
        {currentPage === 'changelog' ? (
          <Suspense fallback={<div className="py-24 text-center font-mono text-xs text-slate-500">Loading changelog…</div>}>
            <ChangelogView
              changelogData={changelogData}
              latestVersion={latestVersion}
              loading={loadingChangelog}
              sourceLabel={changelogSource}
              onBackHome={() => navigateTo('home')}
              onOpenWhatsNew={() => navigateTo('whats-new')}
            />
          </Suspense>
        ) : currentPage === 'whats-new' ? (
          <Suspense fallback={<div className="py-24 text-center font-mono text-xs text-slate-500">Loading What&apos;s New in 4.0…</div>}>
            <WhatsNewView
              latestVersion={latestVersion}
              copiedText={copiedText}
              onCopy={handleCopy}
              onBackHome={() => navigateTo('home')}
              onOpenChangelog={() => navigateTo('changelog')}
              onJumpToTools={() => {
                navigateTo('home');
                setTimeout(() => {
                  const el = document.getElementById('mcp-tools');
                  if (el) el.scrollIntoView({ behavior: 'smooth' });
                }, 80);
              }}
            />
          </Suspense>
        ) : (
          <>
            <HeroSection
              latestVersion={latestVersion}
              navigateTo={navigateTo}
              copiedText={copiedText}
              onCopy={handleCopy}
            />
            <WhatsNewSection
              onOpenWhatsNew={() => navigateTo('whats-new')}
              onOpenChangelog={() => navigateTo('changelog')}
            />
            <FiveAxisSection />
            <SeriesLibrarySection />
            <MediumCatalogSection />
            <ThemeAndFontSection />
            <StudioPreviewSection />
            <RouterPlayground />
            <PipelineAndSkillsSection />
            <WorkflowWalkthroughSection copiedText={copiedText} onCopy={handleCopy} />
            <McpToolsSection copiedText={copiedText} onCopy={handleCopy} />
            <InstallAndFaqSection copiedText={copiedText} onCopy={handleCopy} />
          </>
        )}
      </main>

      <Footer
        latestVersion={latestVersion}
        navigateTo={navigateTo}
        onOpenWhatsNew={() => navigateTo('whats-new')}
        onOpenChangelog={() => navigateTo('changelog')}
      />
    </div>
  );
}
