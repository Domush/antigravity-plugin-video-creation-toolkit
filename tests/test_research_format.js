import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { analyzeScript, fetchYouTubeVideo, parseCaptionXml, requestText } from "../lib/research.js";
import { formatToolResultMarkdown } from "../lib/format.js";
import { formatBrand } from "../lib/format-brand.js";
import { formatStatus } from "../lib/format-status.js";
import { formatDuration } from "../lib/markdown.js";

async function withHttpServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("requestText - follows relative and absolute http redirects up to 5 hops and rejects >5 hops", async () => {
  await withHttpServer(
    (req, res) => {
      if (req.url === "/start") {
        res.writeHead(302, { Location: "/hop-1" });
        res.end();
        return;
      }
      if (req.url === "/hop-1") {
        const host = req.headers.host;
        res.writeHead(302, { Location: `http://${host}/final` });
        res.end();
        return;
      }
      if (req.url === "/final") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("redirect-ok");
        return;
      }
      const loopMatch = /^\/loop-(\d+)$/.exec(req.url || "");
      if (loopMatch) {
        const next = Number.parseInt(loopMatch[1], 10) + 1;
        res.writeHead(302, { Location: `/loop-${next}` });
        res.end();
        return;
      }
      const exactMatch = /^\/exact-(\d+)$/.exec(req.url || "");
      if (exactMatch) {
        const remaining = Number.parseInt(exactMatch[1], 10);
        if (remaining <= 0) {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("five-hops-ok");
        } else {
          res.writeHead(302, { Location: `/exact-${remaining - 1}` });
          res.end();
        }
        return;
      }
      if (req.url === "/err-503") {
        res.writeHead(503, { "Content-Type": "text/plain" });
        res.end("unavailable");
        return;
      }
      res.writeHead(404);
      res.end();
    },
    async (baseUrl) => {
      const okBody = await requestText(`${baseUrl}/start`);
      assert.equal(okBody, "redirect-ok");

      // Exact boundary: 5 redirects succeed
      const exactFive = await requestText(`${baseUrl}/exact-5`);
      assert.equal(exactFive, "five-hops-ok");

      // Non-2xx HTTP status rejects
      await assert.rejects(() => requestText(`${baseUrl}/err-503`), /503/);

      // Hop 0 -> 1 -> 2 -> 3 -> 4 -> 5 -> 6 exceeds MAX_HTTP_REDIRECTS (5)
      await assert.rejects(
        () => requestText(`${baseUrl}/loop-0`),
        /Exceeded maximum redirects \(5\)/
      );
    }
  );
});

test("requestText - accepts exact 5 MB payload and rejects payloads exceeding 5 MB", async () => {
  await withHttpServer(
    (req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      if (req.url === "/exact-5mb") {
        const chunk = Buffer.alloc(1024 * 1024, 65);
        for (let i = 0; i < 5; i += 1) res.write(chunk);
        res.end();
        return;
      }
      const chunk = Buffer.alloc(1024 * 1024, 65);
      for (let i = 0; i < 6; i += 1) {
        res.write(chunk);
      }
      res.end();
    },
    async (baseUrl) => {
      const exact = await requestText(`${baseUrl}/exact-5mb`);
      assert.equal(Buffer.byteLength(exact, "utf8"), 5242880);
      await assert.rejects(
        () => requestText(`${baseUrl}/large`),
        /Response exceeded maximum size of 5242880 bytes/
      );
    }
  );
});

test("research validation & XML entity decoding - lang TypeError, wpm TypeError, and single-pass XML unescape", async () => {
  for (const badLang of [123, "", "   ", null]) {
    await assert.rejects(
      () => fetchYouTubeVideo("dfGifpSSCfM", { lang: badLang, fetcher: async () => "{}" }),
      (err) => err instanceof TypeError && err.message.includes("non-empty lang string")
    );
  }

  for (const badWpm of [Number.NaN, 0, -50, "150", Infinity]) {
    assert.throws(
      () => analyzeScript("Valid spoken sentence.", { wpm: badWpm }),
      (err) => err instanceof TypeError && err.message.includes("wpm to be a positive finite number")
    );
  }

  const parsed = parseCaptionXml(
    `<transcript><text start="1.0">&amp;lt;tag&amp;gt; &apos;quoted&apos; &#x27;hex&#x27; &#x1F600; &#38;</text></transcript>`
  );
  assert.equal(parsed.segments.length, 1);
  // Single-pass unescape: &amp;lt; must decode to "&lt;", never double-unescaping to "<"
  assert.equal(parsed.text, "&lt;tag&gt; 'quoted' 'hex' \u{1F600} &");
  assert.equal(parsed.text.includes("<tag>"), false);
});

test("formatToolResultMarkdown & formatDuration - renders config warnings and rounds 59.99s to 1:00.0", () => {
  const doctorMd = formatToolResultMarkdown("vct_system", {
    action: "doctor",
    platform: "win32",
    arch: "x64",
    runtimes: {
      node: { ok: true, version: "v22.0.0" },
      ffmpeg: { ok: false, error: "not found" },
      ffprobe: { ok: false, error: "not found" },
      python: { ok: false, error: "not found" },
      hyperframes: { ok: false, error: "not found" },
      remotion: { ok: false, error: "not found" },
      browser: { ok: false, path: null },
      blender: { ok: false, error: "not found" }
    },
    capabilities: {},
    recommendations: [],
    configSources: {
      warnings: ['Malformed JSON in config file "/tmp/vct.json": Unexpected token']
    },
    workspaceStats: { worktree: "/tmp/ws", hasProfile: false, dbPath: "/tmp/vct.db", dbSizeBytes: 0 }
  });
  assert.ok(doctorMd.includes("### Config Warnings"));
  assert.ok(doctorMd.includes('Malformed JSON in config file "/tmp/vct.json"'));
  assert.ok(doctorMd.includes("**Profile Configured:** No"));

  const statusMd = formatStatus({
    stats: {
      worktree: "/tmp/ws",
      hasProfile: false,
      totalJobs: 0,
      totalRules: 0,
      dbPath: "/tmp/vct.db",
      dbSizeBytes: 0
    },
    config: {
      defaultEngine: "hyperframes",
      _sources: {
        warnings: ['Invalid config file "/tmp/.agents/vct.json": expected a JSON object']
      }
    },
    jobs: [],
    learnedRules: []
  });
  assert.ok(statusMd.includes("**Profile:** Not configured"));
  assert.ok(statusMd.includes("**Total Jobs:** 0"));
  assert.equal(statusMd.includes("undefined"), false);
  assert.ok(statusMd.includes("### Config Warnings"));
  assert.ok(statusMd.includes('Invalid config file "/tmp/.agents/vct.json"'));

  const statusConfiguredMd = formatToolResultMarkdown("vct_system", {
    action: "job_list",
    stats: {
      worktree: "/tmp/ws",
      hasProfile: true,
      activeBundle: "shorts-vertical",
      totalJobs: 0,
      totalRules: 1,
      dbPath: "/tmp/vct.db",
      dbSizeBytes: 0
    },
    config: { defaultEngine: "hyperframes" },
    jobs: [],
    learnedRules: []
  });
  assert.ok(statusConfiguredMd.includes("**Profile:** Configured (shorts-vertical)"));
  assert.ok(statusConfiguredMd.includes("**Total Jobs:** 0"));

  const getStatusMd = formatStatus({
    action: "job_get",
    job: { id: 7, tool: "vct_render", engine: "hyperframes", status: "running", stage: "encode", progress_pct: 55, pid: 1234, duration_ms: 900 },
    logLines: ["frame 10", "frame 20"]
  });
  assert.ok(getStatusMd.includes("## vct_system (Job #7)"));
  assert.ok(getStatusMd.includes("encode (55%)"));
  assert.ok(getStatusMd.includes("frame 20"));

  const logsStatusMd = formatStatus({
    action: "job_logs", jobId: 7, status: "running", stage: "encode", pid: 1234, logPath: ".vct/logs/7.log", logLines: ["ok line"]
  });
  assert.ok(logsStatusMd.includes("## vct_system (Logs — Job #7)"));
  assert.ok(logsStatusMd.includes("ok line"));

  const cancelSkipMd = formatStatus({ action: "job_cancel", jobId: 7, cancelled: false, job: { status: "ok" } });
  assert.ok(cancelSkipMd.includes("Cancel Skipped"));
  const cancelOkMd = formatStatus({ action: "job_cancel", jobId: 8, cancelled: true, terminatedPid: 555, job: { status: "cancelled" } });
  assert.ok(cancelOkMd.includes("**Terminated PID:** 555"));

  assert.equal(formatDuration(59.99), "1:00.0");
  assert.equal(formatDuration(0), "0:00.0");
  assert.equal(formatDuration(-1), "0:00");
  assert.equal(formatDuration(3661.2), "1:01:01.2");
});

test("formatBrand & axisTakeaways - formats v2 5-axis profile, axes_list, and probe/qa axis takeaways", () => {
  const axesMd = formatBrand({
    action: "axes_list",
    formats: [{ id: "shorts-9x16" }],
    themes: [{ id: "neutral-dark" }, { id: "neutral-light" }],
    installedThemes: [{ slug: "acme" }],
    mediums: [{ id: "kinetic-beat-montage" }],
    editorials: [{ id: "product-pitch" }],
    bundles: [{ id: "shorts-vertical" }]
  });
  assert.ok(axesMd.includes("## vct_brand (5-Axis Catalog)"));
  assert.ok(axesMd.includes("**Formats (1):** `shorts-9x16`"));
  assert.ok(axesMd.includes("**Built-in Themes (2):** `neutral-dark`, `neutral-light`"));
  assert.ok(axesMd.includes("**Installed Themes (1):** `acme`"));
  assert.ok(axesMd.includes("**Mediums (1):** `kinetic-beat-montage`"));
  assert.ok(axesMd.includes("**Editorials (1):** `product-pitch`"));
  assert.ok(axesMd.includes("**Bundles (1):** `shorts-vertical`"));

  const getMd = formatBrand({
    action: "get",
    configured: true,
    worktree: "/tmp/ws",
    source: "profile.json",
    activeBundle: "shorts-vertical",
    learnedRulesCount: 2,
    profile: {
      schemaVersion: 2,
      name: "V2 Brand",
      format: { id: "shorts-9x16", resolution: "1080x1920", fps: 30 },
      theme: { id: "neutral-dark" },
      medium: { id: "kinetic-beat-montage" },
      editorial: { id: "product-pitch" }
    }
  });
  assert.ok(getMd.includes("**Active Bundle:** `shorts-vertical`"));
  assert.ok(getMd.includes("**Axes:** format=`shorts-9x16`, theme=`neutral-dark`, medium=`kinetic-beat-montage`, editorial=`product-pitch`"));
  assert.ok(getMd.includes("**Learned Rules Active:** 2"));

  const unconfiguredMd = formatBrand({
    action: "get",
    configured: false,
    worktree: "/tmp/ws",
    bundlesAvailable: ["neutral", "shorts-vertical"]
  });
  assert.ok(unconfiguredMd.includes("**Configured:** No"));
  assert.ok(unconfiguredMd.includes("`neutral`, `shorts-vertical`"));

  const probeMd = formatToolResultMarkdown("vct_qa", {
    action: "probe",
    filePath: "/tmp/sample.mp4",
    sizeBytes: 1024,
    durationSeconds: 12.5,
    formatName: "mp4",
    axisTakeaways: {
      format: "9:16 vertical short",
      theme: "High contrast dark palette",
      medium: "Fast kinetic typography",
      editorial: "Tight hook pacing"
    }
  });
  assert.ok(probeMd.includes("### Per-Axis Takeaways"));
  assert.ok(probeMd.includes("**Format:** 9:16 vertical short"));
  assert.ok(probeMd.includes("**Theme:** High contrast dark palette"));
  assert.ok(probeMd.includes("**Medium:** Fast kinetic typography"));
  assert.ok(probeMd.includes("**Editorial:** Tight hook pacing"));

  const qaMd = formatToolResultMarkdown("vct_qa", {
    passed: true,
    probe: { filePath: "/tmp/out.mp4", durationSeconds: 30 },
    framePaths: [],
    warnings: [],
    axisTakeaways: {
      format: "Exact 1080x1920",
      theme: "Palette consistent",
      medium: "Smooth easing",
      editorial: "Audio -14 LUFS"
    }
  });
  assert.ok(qaMd.includes("### Per-Axis Takeaways"));
  assert.ok(qaMd.includes("**Editorial:** Audio -14 LUFS"));
});
