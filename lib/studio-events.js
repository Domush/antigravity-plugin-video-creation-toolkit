/**
 * Register Studio interactive write-back and voice routes on SidecarApp.
 */
export function registerSidecarActionRoutes(app, wrapSidecarJson, handlers) {
  app.api("/api/media-review/decision", wrapSidecarJson("POST /api/media-review/decision", (d) => handlers.postMediaReviewDecision(d)), "POST");
  app.api("/api/notes", wrapSidecarJson("GET /api/notes", (d) => handlers.getReviewNotes(d)), "GET");
  app.api("/api/notes", wrapSidecarJson("POST /api/notes", (d) => handlers.postReviewNote(d)), "POST");
  app.api("/api/notes/delete", wrapSidecarJson("POST /api/notes/delete", (d) => handlers.postDeleteReviewNote(d)), "POST");
  app.api("/api/notes/promote", wrapSidecarJson("POST /api/notes/promote", (d) => handlers.postPromoteReviewNote(d)), "POST");
  app.api("/api/script/segment", wrapSidecarJson("POST /api/script/segment", (d) => handlers.postPatchScriptSegment(d)), "POST");
  app.api("/api/jobs/logs", wrapSidecarJson("GET /api/jobs/logs", (d) => handlers.getJobLogs(d)), "GET");
  app.api("/api/jobs/cancel", wrapSidecarJson("POST /api/jobs/cancel", (d) => handlers.postCancelJob(d)), "POST");
  app.api("/api/voices", wrapSidecarJson("GET /api/voices", (d) => handlers.getVoices(d)), "GET");
  app.api("/api/voices/select", wrapSidecarJson("POST /api/voices/select", (d) => handlers.postSelectVoice(d)), "POST");
}

/**
 * Handle SSE /api/events and write-back HTTP routes in standalone Studio server mode.
 * Returns true if the request was handled.
 */
export async function handleStandaloneActionRequest({
  req,
  res,
  url,
  handlers,
  securityHeaders,
  sendJson,
  assertLocalStandaloneRequest,
  readJsonBody
}) {
  if (url.pathname === "/api/events") {
    if (req.method !== "GET") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
    const params = Object.fromEntries(url.searchParams.entries());
    res.writeHead(200, {
      ...securityHeaders,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive"
    });
    let lastSig = handlers.getWorkspaceSignature(params);
    res.write(`event: ready\ndata: ${JSON.stringify({ sig: lastSig })}\n\n`);
    const tick = setInterval(() => {
      try {
        const nextSig = handlers.getWorkspaceSignature(params);
        if (nextSig !== lastSig) {
          lastSig = nextSig;
          res.write(`event: update\ndata: ${JSON.stringify({ sig: nextSig })}\n\n`);
        } else {
          res.write(": ping\n\n");
        }
      } catch {
        // Ignore transient stat race
      }
    }, 1200);
    req.on("close", () => clearInterval(tick));
    return true;
  }

  const writeRoutes = {
    "/api/media-review/decision": handlers.postMediaReviewDecision,
    "/api/notes/delete": handlers.postDeleteReviewNote,
    "/api/notes/promote": handlers.postPromoteReviewNote,
    "/api/script/segment": handlers.postPatchScriptSegment,
    "/api/jobs/cancel": handlers.postCancelJob,
    "/api/voices/select": handlers.postSelectVoice
  };
  if (Object.hasOwn(writeRoutes, url.pathname)) {
    if (req.method !== "POST") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
    assertLocalStandaloneRequest(req);
    const payload = await writeRoutes[url.pathname]({ ...Object.fromEntries(url.searchParams.entries()), ...(await readJsonBody(req)) });
    sendJson(res, 200, payload);
    return true;
  }
  if (url.pathname === "/api/notes") {
    const queryParams = Object.fromEntries(url.searchParams.entries());
    if (req.method === "GET") { sendJson(res, 200, handlers.getReviewNotes(queryParams)); return true; }
    if (req.method === "POST") {
      assertLocalStandaloneRequest(req);
      sendJson(res, 200, handlers.postReviewNote({ ...queryParams, ...(await readJsonBody(req)) }));
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed" });
    return true;
  }
  if (url.pathname === "/api/jobs/logs") {
    if (req.method !== "GET") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
    sendJson(res, 200, handlers.getJobLogs(Object.fromEntries(url.searchParams.entries())));
    return true;
  }
  if (url.pathname === "/api/voices") {
    if (req.method !== "GET") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
    sendJson(res, 200, handlers.getVoices(Object.fromEntries(url.searchParams.entries())));
    return true;
  }
  return false;
}
