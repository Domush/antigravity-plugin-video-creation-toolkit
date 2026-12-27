import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import { saveVoiceProfile } from "../lib/voice-library.js";
import { BASE_SECURITY_HEADERS } from "../sidecars/studio/handlers.mjs";
import { startStudioServer } from "../sidecars/studio/server.mjs";
import { createStubDoctorReport, makeIsolatedEnv } from "./helpers/studio_test_helpers.js";

function rawHttpStatus(port, reqPath, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: reqPath, method, headers }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
}

test("startStudioServer - 5-axis routes, themes, fonts CSS/woff2, voice audition, and corrupt profile 409", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-v2-"));
  const workspace = path.join(tmpRoot, "workspace");
  const vctDir = path.join(workspace, ".vct");
  const fontsDir = path.join(workspace, "assets", "fonts");
  const themesDir = path.join(vctDir, "themes");
  const dbPath = path.join(vctDir, "vct.db");
  const env = makeIsolatedEnv(tmpRoot);
  let store = null;
  let serverHandle = null;

  try {
    fs.mkdirSync(vctDir, { recursive: true });
    fs.mkdirSync(fontsDir, { recursive: true });
    fs.mkdirSync(env.VCT_VOICES_DIR, { recursive: true });

    const sampleRefWav = path.join(tmpRoot, "ref-voice.wav");
    fs.writeFileSync(sampleRefWav, Buffer.concat([Buffer.from("RIFF0000WAVEfmt "), Buffer.alloc(44)]));
    const savedVoice = saveVoiceProfile({
      id: "studio-test-voice",
      name: "Studio Test Voice",
      referenceAudio: sampleRefWav,
      referenceText: "Testing studio voice audition.",
      env
    });

    const fontBytes = Buffer.from("wOF2testfontbytes");
    fs.writeFileSync(path.join(fontsDir, "acme-display-normal-400-01234567.woff2"), fontBytes);
    fs.writeFileSync(path.join(workspace, "sparse.md"), "# Sparse Brand\nNo palette tokens.\n", "utf8");

    store = new VctStore({ cwd: workspace, dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    serverHandle = await startStudioServer({
      cwd: workspace,
      store,
      port: 0,
      lockWorkspace: false,
      forceStandalone: true,
      env,
      doctorRunner: async () => createStubDoctorReport({ ffmpegOk: true, blenderOk: false })
    });

    // 1. GET /api/axes exact catalog counts
    const axesRes = await fetch(`${serverHandle.url}/api/axes`);
    assert.equal(axesRes.status, 200);
    const axes = await axesRes.json();
    assert.equal(axes.schemaVersion, 2);
    assert.equal(axes.formats.length, 6);
    assert.equal(axes.builtinThemes.length, 5);
    assert.equal(axes.mediums.length, 25);
    assert.equal(axes.editorials.length, 6);
    assert.equal(axes.bundles.length, 6);
    assert.equal(axes.shots.length, 15);
    assert.equal(axes.bundledFonts.length, 18);

    // 2. POST /api/profile/update: bundle switch, axis update clearing activeBundle, redaction & validation
    const bundleRes = await fetch(`${serverHandle.url}/api/profile/update`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundleId: "shorts-vertical" })
    });
    assert.equal(bundleRes.status, 200);
    const bundleJson = await bundleRes.json();
    assert.equal(bundleJson.activeBundle, "shorts-vertical");
    assert.equal(bundleJson.profile.schemaVersion, 2);

    const voiceProf = resolveBundleProfile("shorts-vertical");
    voiceProf.editorial.voiceover.referenceAudio = savedVoice.referenceAudio;
    store.saveProfile(workspace, voiceProf, { writeFiles: true });

    const redactRes = await fetch(`${serverHandle.url}/api/profile/update`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ axis: "format", presetId: "youtube-16x9" })
    });
    assert.equal(redactRes.status, 200);
    const redactJson = await redactRes.json();
    assert.equal(redactJson.activeBundle, null);
    assert.equal(redactJson.profile.editorial.voiceover.referenceAudio, "reference.wav");
    const onDisk = JSON.parse(fs.readFileSync(path.join(vctDir, "profile.json"), "utf8"));
    assert.equal(onDisk.editorial.voiceover.referenceAudio, savedVoice.referenceAudio);

    const badColorRes = await fetch(`${serverHandle.url}/api/profile/update`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ axis: "theme", patch: { colors: { primary: "url(javascript:alert(1))" } } })
    });
    assert.equal(badColorRes.status, 400);

    const badFontRes = await fetch(`${serverHandle.url}/api/profile/update`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ axis: "theme", patch: { fonts: { heading: "Inter; background:red" } } })
    });
    assert.equal(badFontRes.status, 400);

    // 3. POST /api/themes/fonts/resolve preserves activeBundle and returns downloadedFiles
    const reBundle = resolveBundleProfile("shorts-vertical");
    store.saveProfile(workspace, reBundle, { writeFiles: true });
    const resolveRes = await fetch(`${serverHandle.url}/api/themes/fonts/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fontMode: "map" })
    });
    assert.equal(resolveRes.status, 200);
    const resolveJson = await resolveRes.json();
    assert.equal(resolveJson.profile.activeBundle, "shorts-vertical");
    assert.equal(Array.isArray(resolveJson.downloadedFiles), true);

    // 4. GET /api/themes/catalog & low-confidence POST /api/themes/install writes nothing to .vct/themes/
    const catRes = await fetch(`${serverHandle.url}/api/themes/catalog?source=hyperframes`);
    assert.equal(catRes.status, 200);
    const catJson = await catRes.json();
    assert.equal(catJson.ok, true);
    assert.equal(Array.isArray(catJson.hyperframesPresets), true);

    const lowConfRes = await fetch(`${serverHandle.url}/api/themes/install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "local", localFilePath: "sparse.md" })
    });
    assert.equal(lowConfRes.status, 200);
    const lowConfJson = await lowConfRes.json();
    assert.equal(lowConfJson.installed, false);
    assert.equal(lowConfJson.needsConfirmation, true);
    assert.equal(fs.existsSync(themesDir) ? fs.readdirSync(themesDir).length : 0, 0);

    // 5. GET /api/fonts/css with a non-bundled font unconditionally preserves ?workspace= and ?token=
    const customFontProfile = resolveBundleProfile("shorts-vertical");
    customFontProfile.theme.fonts.heading = "Acme Display";
    store.saveProfile(workspace, customFontProfile, { writeFiles: true });

    const cssRes = await fetch(`${serverHandle.url}/api/fonts/css?workspace=${encodeURIComponent(workspace)}&token=tok123`);
    assert.equal(cssRes.status, 200);
    assert.ok(cssRes.headers.get("content-type").startsWith("text/css"));
    const cssText = await cssRes.text();
    assert.ok(cssText.includes("/api/fonts/acme-display-normal-400-01234567.woff2"));
    assert.ok(cssText.includes(`workspace=${encodeURIComponent(workspace)}`));
    assert.ok(cssText.includes("token=tok123"));

    // Unsafe query param rejected with 400 and non-GET rejected with 405
    const unsafeCssRes = await fetch(`${serverHandle.url}/api/fonts/css?workspace=${encodeURIComponent(workspace)}&token=${encodeURIComponent("bad;url(x)")}`);
    assert.equal(unsafeCssRes.status, 400);
    assert.equal((await fetch(`${serverHandle.url}/api/fonts/css`, { method: "POST" })).status, 405);

    const fontRes = await fetch(`${serverHandle.url}/api/fonts/acme-display-normal-400-01234567.woff2`);
    assert.equal(fontRes.status, 200);
    assert.equal(fontRes.headers.get("content-type"), "font/woff2");
    for (const [header, value] of Object.entries(BASE_SECURITY_HEADERS)) {
      assert.equal(fontRes.headers.get(header.toLowerCase()), value, `Missing/mismatched ${header} on font response`);
    }
    assert.deepEqual(Buffer.from(await fontRes.arrayBuffer()), fontBytes);

    for (const badFontPath of ["/api/fonts/..%2F..%2Fsecret.woff2", "/api/fonts/bad.ttf", "/api/fonts/missing.woff2"]) {
      const badFRes = await fetch(`${serverHandle.url}${badFontPath}`);
      assert.ok([400, 403, 404].includes(badFRes.status), `Expected 400/403/404 for ${badFontPath}, got ${badFRes.status}`);
    }

    // 6. GET /api/voices/audition
    const audRes = await fetch(`${serverHandle.url}/api/voices/audition?voiceId=studio-test-voice`);
    assert.equal(audRes.status, 200);
    assert.equal(audRes.headers.get("content-type"), "audio/wav");
    assert.equal((await audRes.arrayBuffer()).byteLength, 60);
    assert.equal((await fetch(`${serverHandle.url}/api/voices/audition?voiceId=no-such-voice`)).status, 404);

    // 7. Corrupt .vct/profile.json returns 409 on partial axis update
    fs.writeFileSync(path.join(vctDir, "profile.json"), "{broken-json", "utf8");
    const corruptRes = await fetch(`${serverHandle.url}/api/profile/update`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ axis: "format", presetId: "shorts-9x16" })
    });
    assert.equal(corruptRes.status, 409);
  } finally {
    if (serverHandle) await serverHandle.close();
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - DNS-rebinding Host/Origin 403 and clean SSE client termination", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-sse-"));
  const workspace = path.join(tmpRoot, "workspace");
  const env = makeIsolatedEnv(tmpRoot);
  let serverHandle = null;
  let sseReq = null;

  try {
    fs.mkdirSync(path.join(workspace, ".vct"), { recursive: true });
    serverHandle = await startStudioServer({
      cwd: workspace,
      port: 0,
      lockWorkspace: false,
      forceStandalone: true,
      env,
      doctorRunner: async () => createStubDoctorReport()
    });

    assert.equal(await rawHttpStatus(serverHandle.port, "/api/axes", { headers: { Host: "evil.example.com" } }), 403);
    assert.equal(await rawHttpStatus(serverHandle.port, "/api/axes", { headers: { Host: "bad host:invalid" } }), 403);
    assert.equal(await rawHttpStatus(serverHandle.port, "/api/events", { headers: { Origin: "https://evil.example.com" } }), 403);

    const sseClosed = new Promise((resolve) => {
      sseReq = http.get(`${serverHandle.url}/api/events`);
      sseReq.once("response", (res) => {
        res.once("end", () => resolve("end"));
        res.once("close", () => resolve("close"));
      });
    });

    await new Promise((resolve, reject) => {
      sseReq.once("response", (res) => {
        assert.equal(res.statusCode, 200);
        res.once("data", (chunk) => {
          assert.ok(chunk.toString("utf8").includes("event: ready"));
          resolve();
        });
      });
      sseReq.once("error", reject);
    });

    await serverHandle.close();
    serverHandle = null;
    const closeReason = await sseClosed;
    assert.ok(closeReason === "end" || closeReason === "close");
  } finally {
    if (sseReq && !sseReq.destroyed) sseReq.destroy();
    if (serverHandle) await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
