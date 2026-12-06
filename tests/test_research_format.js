import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { analyzeScript, fetchYouTubeVideo, parseCaptionXml, requestText } from "../lib/research.js";
import { formatToolResultMarkdown } from "../lib/format.js";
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
      res.writeHead(404);
      res.end();
    },
    async (baseUrl) => {
      const okBody = await requestText(`${baseUrl}/start`);
      assert.equal(okBody, "redirect-ok");

      // Hop 0 -> 1 -> 2 -> 3 -> 4 -> 5 -> 6 exceeds MAX_HTTP_REDIRECTS (5)
      await assert.rejects(
        () => requestText(`${baseUrl}/loop-0`),
        /Exceeded maximum redirects \(5\)/
      );
    }
  );
});

test("requestText - rejects payloads exceeding 5 MB", async () => {
  await withHttpServer(
    (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      const chunk = Buffer.alloc(1024 * 1024, 65);
      for (let i = 0; i < 6; i += 1) {
        res.write(chunk);
      }
      res.end();
    },
    async (baseUrl) => {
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
  const doctorMd = formatToolResultMarkdown("vct_doctor", {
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
    workspaceStats: { worktree: "/tmp/ws", hasBrandSystem: false, dbPath: "/tmp/vct.db", dbSizeBytes: 0 }
  });
  assert.ok(doctorMd.includes("### Config Warnings"));
  assert.ok(doctorMd.includes('Malformed JSON in config file "/tmp/vct.json"'));

  const statusMd = formatToolResultMarkdown("vct_status", {
    stats: {
      worktree: "/tmp/ws",
      hasBrandSystem: false,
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
  assert.ok(statusMd.includes("### Config Warnings"));
  assert.ok(statusMd.includes('Invalid config file "/tmp/.agents/vct.json"'));

  assert.equal(formatDuration(59.99), "1:00.0");
  assert.equal(formatDuration(0), "0:00.0");
  assert.equal(formatDuration(-1), "0:00");
  assert.equal(formatDuration(3661.2), "1:01:01.2");
});
