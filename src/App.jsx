import React, { useState, useEffect, useCallback, useRef } from 'react';
import Navbar from './components/Navbar.jsx';
import HeroSection from './components/HeroSection.jsx';
import WorkflowWalkthroughSection from './components/WorkflowWalkthroughSection.jsx';
import StudioPreviewSection from './components/StudioPreviewSection.jsx';
import RouterPlayground from './components/RouterPlayground.jsx';
import PipelineAndSkillsSection from './components/PipelineAndSkillsSection.jsx';
import McpToolsSection from './components/McpToolsSection.jsx';
import InstallAndFaqSection from './components/InstallAndFaqSection.jsx';
import ChangelogView from './components/ChangelogView.jsx';
import Footer from './components/Footer.jsx';
import { BUNDLED_CHANGELOG } from './data/siteContent.js';

function parseMarkdownToChangelog(markdown) {
  const releases = [];
  let current = null;
  let mode = null;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    const verMatch = line.match(/^##\s+\[([^\]]+)\]\s*-\s*(.+)$/);
    if (verMatch) {
      if (current) releases.push(current);
      current = {
        version: verMatch[1].trim(),
        date: verMatch[2].trim(),
        isLatest: releases.length === 0,
        added: [],
        changed: [],
        fixed: [],
      };
      mode = null;
      continue;
    }
    if (!current) continue;
    if (/^###\s+Added/i.test(line)) {
      mode = 'added';
      continue;
    }
    if (/^###\s+Changed/i.test(line)) {
      mode = 'changed';
      continue;
    }
    if (/^###\s+Fixed/i.test(line)) {
      mode = 'fixed';
      continue;
    }
    const itemMatch = line.match(/^-\s+\*\*([^*]+)\*\*:\s*(.+)$/);
    if (itemMatch && mode) {
      current[mode].push({ title: itemMatch[1].trim(), desc: itemMatch[2].trim() });
    }
  }
  if (current) releases.push(current);
  return releases;
}

export default function App() {
  const [currentPage, setCurrentPage] = useState(() =>
    window.location.hash === '#changelog' ? 'changelog' : 'home'
  );
  const [copiedText, setCopiedText] = useState('');
  const [changelogData, setChangelogData] = useState(BUNDLED_CHANGELOG);
  const [latestVersion, setLatestVersion] = useState(BUNDLED_CHANGELOG[0].version);
  const [loadingChangelog, setLoadingChangelog] = useState(false);
  const [changelogSource, setChangelogSource] = useState('Bundled Fallback');
  const copyTimerRef = useRef(null);

  const navigateTo = useCallback((page) => {
    setCurrentPage(page);
    if (page === 'changelog') {
      window.location.hash = 'changelog';
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    const onHash = () => {
      setCurrentPage(window.location.hash === '#changelog' ? 'changelog' : 'home');
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    let cancelled = false;

    async function hydrateLiveMeta() {
      setLoadingChangelog(true);
      try {
        const npmRes = await fetch(
          'https://registry.npmjs.org/antigravity-plugin-video-creation-toolkit/latest',
          { signal: controller.signal }
        );
        if (npmRes.ok) {
          const pkg = await npmRes.json();
          if (!cancelled && pkg?.version) {
            setLatestVersion(pkg.version);
          }
        }
      } catch {
        // Offline, aborted, or unpublished yet — keep bundled version fallback
      }

      try {
        const mdRes = await fetch(
          'https://raw.githubusercontent.com/Domush/antigravity-plugin-video-creation-toolkit/main/CHANGELOG.md',
          { signal: controller.signal }
        );
        if (mdRes.ok) {
          const mdText = await mdRes.text();
          const parsed = parseMarkdownToChangelog(mdText);
          if (!cancelled && parsed.length > 0) {
            setChangelogData(parsed);
            setChangelogSource('GitHub Live CHANGELOG.md');
          }
        }
      } catch {
        // Keep bundled fallback
      } finally {
        clearTimeout(timeoutId);
        if (!cancelled) setLoadingChangelog(false);
      }
    }
    hydrateLiveMeta();
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback((text) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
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
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <Navbar
        currentPage={currentPage}
        latestVersion={latestVersion}
        navigateTo={navigateTo}
      />

      <main className="flex-1">
        {currentPage === 'changelog' ? (
          <ChangelogView
            changelogData={changelogData}
            latestVersion={latestVersion}
            loading={loadingChangelog}
            sourceLabel={changelogSource}
            onBackHome={() => navigateTo('home')}
          />
        ) : (
          <>
            <HeroSection
              latestVersion={latestVersion}
              navigateTo={navigateTo}
              copiedText={copiedText}
              onCopy={handleCopy}
            />
            <WorkflowWalkthroughSection copiedText={copiedText} onCopy={handleCopy} />
            <StudioPreviewSection />
            <RouterPlayground />
            <PipelineAndSkillsSection />
            <McpToolsSection copiedText={copiedText} onCopy={handleCopy} />
            <InstallAndFaqSection copiedText={copiedText} onCopy={handleCopy} />
          </>
        )}
      </main>

      <Footer latestVersion={latestVersion} navigateTo={navigateTo} />
    </div>
  );
}
