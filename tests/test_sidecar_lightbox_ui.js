import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VctStore } from "../lib/store.js";
import { BASE_SECURITY_HEADERS, HTML_SECURITY_HEADERS } from "../sidecars/studio/handlers.mjs";
import { startStudioServer } from "../sidecars/studio/server.mjs";
import { createSidecarUiDocument, loadSidecarUiScript, mountSidecarUiDom } from "./helpers/studio_dom_harness.js";
import { REPO_ROOT, createStubDoctorReport, makeIsolatedEnv } from "./helpers/studio_test_helpers.js";

test("static & HTTP route contracts - lightbox.js and index.html match studio invariants", async () => {
  const lightboxSrc = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "lightbox.js"), "utf8");
  const lineCount = lightboxSrc.split(/\r?\n/).length;
  assert.ok(lineCount < 500, `Expected lightbox.js (${lineCount} lines) < 500`);
  assert.equal(/\.innerHTML\s*=/.test(lightboxSrc), false, "Forbidden innerHTML assignment in lightbox.js");

  const htmlSrc = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "index.html"), "utf8");
  for (const id of ["monitor-panel", "lightbox-prev-btn", "lightbox-next-btn", "lightbox-caption"]) {
    assert.ok(htmlSrc.includes(`id="${id}"`), `index.html missing #${id}`);
  }
  assert.equal(htmlSrc.includes("jobs-video-preview"), false, "index.html must not contain #jobs-video-preview");
  const lbPos = htmlSrc.indexOf("lightbox.js");
  const mvPos = htmlSrc.indexOf("/monitor-view.js");
  const jvPos = htmlSrc.indexOf("/jobs-view.js");
  const appPos = htmlSrc.indexOf("/app.js");
  assert.ok(lbPos > 0 && mvPos > lbPos && jvPos > mvPos && appPos > jvPos, "index.html must load lightbox.js, monitor-view.js, jobs-view.js, app.js");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-ui-"));
  const workspace = path.join(tmpRoot, "workspace");
  const env = makeIsolatedEnv(tmpRoot);
  let store = null;
  let server = null;
  try {
    fs.mkdirSync(path.join(workspace, ".vct"), { recursive: true });
    store = new VctStore({ cwd: workspace, dbPath: path.join(tmpRoot, "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    server = await startStudioServer({
      cwd: workspace,
      store,
      port: 0,
      forceStandalone: true,
      env,
      doctorRunner: async () => createStubDoctorReport()
    });

    const lbRes = await fetch(`${server.url}/lightbox.js`);
    assert.equal(lbRes.status, 200);
    assert.equal(lbRes.headers.get("content-type"), "application/javascript; charset=utf-8");
    for (const [hdr, expectedVal] of Object.entries(BASE_SECURITY_HEADERS)) {
      assert.equal(lbRes.headers.get(hdr.toLowerCase()), expectedVal, `Expected ${hdr} on /lightbox.js`);
    }
    assert.equal(await lbRes.text(), lightboxSrc);

    const idxRes = await fetch(`${server.url}/`);
    assert.equal(idxRes.status, 200);
    for (const [hdr, expectedVal] of Object.entries(HTML_SECURITY_HEADERS)) {
      assert.equal(idxRes.headers.get(hdr.toLowerCase()), expectedVal, `Expected ${hdr} on /`);
    }
    assert.equal(await idxRes.text(), htmlSrc);
    assert.equal((await fetch(`${server.url}/nonexistent.js`)).status, 404);
  } finally {
    if (server) await server.close();
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStudioLightbox - carousel navigation, keyboard handling, focus restoration, and listener detach", () => {
  const emptyDoc = createSidecarUiDocument();
  const { VctStudioLightbox: noModalLb } = loadSidecarUiScript(emptyDoc, "lightbox.js");
  noModalLb.init();
  noModalLb.setGallery([{ label: "A", src: "/a.png" }]);
  noModalLb.openAt(0);
  assert.equal(noModalLb.isOpen(), false);

  const doc = createSidecarUiDocument();
  mountSidecarUiDom(doc, { includeLightbox: true, includeJobs: false });
  const triggerBtn = doc.createElement("button");
  triggerBtn.id = "trigger-thumb";
  doc.body.append(triggerBtn);
  const { VctStudioLightbox: lb } = loadSidecarUiScript(doc, "lightbox.js");

  const modal = doc.getElementById("lightbox-modal");
  const titleEl = doc.getElementById("lightbox-title");
  const imgEl = doc.getElementById("lightbox-img");
  const captionEl = doc.getElementById("lightbox-caption");
  const prevBtn = doc.getElementById("lightbox-prev-btn");
  const nextBtn = doc.getElementById("lightbox-next-btn");
  const closeBtn = doc.getElementById("lightbox-close-btn");

  lb.init();
  lb.init(); // idempotent
  lb.openAt(0);
  assert.equal(lb.isOpen(), false);
  lb.open("Empty", "");
  assert.equal(lb.isOpen(), false);

  lb.setGallery([
    null,
    { label: "Missing src" },
    { label: "Blank src", src: "" },
    { label: "Sheet", src: "/sheet.png", caption: "   " },
    { label: "Shot 1", src: "/shot1.png", caption: "Opening hook" },
    { label: "Shot 2", src: "/shot2.png", caption: "CTA card" }
  ]);

  triggerBtn.focus();
  lb.openAt(NaN);
  assert.equal(lb.isOpen(), true);
  assert.equal(doc.listenerCount("keydown"), 1);
  assert.equal(doc.activeElement, closeBtn);
  assert.equal(titleEl.textContent, "1 / 3 — Sheet");
  assert.equal(imgEl.src, "/sheet.png");
  assert.equal(captionEl.textContent, "");
  assert.equal(captionEl.classList.contains("hidden"), true);
  assert.equal(prevBtn.disabled, false);
  assert.equal(nextBtn.disabled, false);

  lb.prev();
  assert.equal(titleEl.textContent, "3 / 3 — Shot 2");
  assert.equal(imgEl.src, "/shot2.png");
  assert.equal(captionEl.textContent, "CTA card");
  assert.equal(captionEl.classList.contains("hidden"), false);

  nextBtn.click();
  assert.equal(titleEl.textContent, "1 / 3 — Sheet");

  const rightEvt = doc.dispatchEvent({ type: "keydown", key: "ArrowRight" });
  assert.equal(rightEvt.defaultPrevented, true);
  assert.equal(titleEl.textContent, "2 / 3 — Shot 1");
  assert.equal(captionEl.textContent, "Opening hook");

  const leftEvt = doc.dispatchEvent({ type: "keydown", key: "ArrowLeft" });
  assert.equal(leftEvt.defaultPrevented, true);
  assert.equal(titleEl.textContent, "1 / 3 — Sheet");

  const enterEvt = doc.dispatchEvent({ type: "keydown", key: "Enter" });
  assert.equal(enterEvt.defaultPrevented, false);

  // setGallery while open preserves active src at its updated index
  lb.setGallery([
    { label: "Shot 1", src: "/shot1.png", caption: "Moved" },
    { label: "Sheet", src: "/sheet.png", caption: "Kept" }
  ]);
  assert.equal(titleEl.textContent, "2 / 2 — Sheet");
  assert.equal(captionEl.textContent, "Kept");

  modal.dispatchEvent({ type: "click", target: titleEl });
  assert.equal(lb.isOpen(), true);

  const escEvt = doc.dispatchEvent({ type: "keydown", key: "Escape" });
  assert.equal(escEvt.defaultPrevented, true);
  assert.equal(lb.isOpen(), false);
  assert.equal(doc.listenerCount("keydown"), 0);
  assert.equal(imgEl.getAttribute("src"), null);
  assert.equal(captionEl.classList.contains("hidden"), true);
  assert.equal(doc.activeElement, triggerBtn);

  // Disconnected trigger does not steal focus on close
  lb.openAt(99);
  assert.equal(titleEl.textContent, "2 / 2 — Sheet");
  doc.body.removeChild(triggerBtn);
  modal.dispatchEvent({ type: "click", target: modal });
  assert.equal(lb.isOpen(), false);
  assert.equal(doc.activeElement, closeBtn);

  // Unmatched open() disables nav; destroy() clears gallery and listeners
  lb.open("Standalone", "/solo.png");
  assert.equal(titleEl.textContent, "1 / 1 — Standalone");
  assert.equal(prevBtn.disabled, true);
  assert.equal(nextBtn.disabled, true);
  lb.destroy();
  assert.equal(lb.isOpen(), false);
  assert.equal(doc.listenerCount("keydown"), 0);
  lb.openAt(0);
  assert.equal(lb.isOpen(), false);
});
