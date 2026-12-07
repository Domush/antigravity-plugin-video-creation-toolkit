import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_STALL_TIMEOUT_MS = 20000;
const DEFAULT_MAX_RETRIES = 3;

export function defaultHttpGet(url, headersOrCallback, maybeCallback) {
  const parsed = new URL(url);
  const mod = parsed.protocol === "http:" ? http : https;
  const hasHeaders = typeof headersOrCallback === "object" && headersOrCallback !== null;
  const extraHeaders = hasHeaders ? headersOrCallback : {};
  const callback = hasHeaders ? maybeCallback : headersOrCallback;
  return mod.get(parsed, { headers: { "User-Agent": "antigravity-vct/1.0", ...extraHeaders } }, callback);
}

function invokeHttpGet(httpGet, targetUrl, headers, callback) {
  if (httpGet === defaultHttpGet) {
    return defaultHttpGet(targetUrl, headers, callback);
  }
  if (httpGet.length >= 3) {
    return httpGet(targetUrl, { headers }, callback);
  }
  return httpGet(targetUrl, callback);
}

function parseContentRangeHeader(headerValue) {
  if (typeof headerValue !== "string") return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(headerValue.trim());
  if (!match) return null;
  const start = Number.parseInt(match[1], 10);
  const end = Number.parseInt(match[2], 10);
  const total = match[3] === "*" ? null : Number.parseInt(match[3], 10);
  return { start, end, total };
}

function formatTruncatedError(targetUrl, received, expected, detail = null) {
  return new Error(
    `Truncated download for ${targetUrl}: received ${received} of ${expected} bytes${detail ? ` (${detail})` : ""}`
  );
}

function removePartFileSafe(partPath) {
  try {
    if (fs.existsSync(partPath)) {
      fs.rmSync(partPath, { force: true });
    }
  } catch {
    // Best-effort cleanup of incomplete download artifact
  }
}

function runSingleDownloadAttempt(
  url,
  resolvedDest,
  partPath,
  { maxRedirects, timeoutMs, stallTimeoutMs, httpGet, resumeFromBytes, abortSignal }
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let activeOut = null;
    let outClosed = false;
    let activeReq = null;
    let activeRes = null;
    let stallTimer = null;

    const clearStallTimer = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const fail = (err, retryable = false) => {
      if (settled) return;
      settled = true;
      clearStallTimer();
      const tagged = err instanceof Error ? err : new Error(String(err));
      tagged._retryable = Boolean(retryable);
      if (activeRes && !activeRes.destroyed) {
        try { activeRes.destroy(); } catch { /* ignore */ }
      }
      if (activeReq && !activeReq.destroyed) {
        try { activeReq.destroy(); } catch { /* ignore */ }
      }
      const finalizeFailure = () => reject(tagged);
      if (activeOut && !outClosed) {
        activeOut.once("close", finalizeFailure);
        activeOut.destroy();
      } else {
        finalizeFailure();
      }
    };

    const onAbort = () => {
      const err = new Error(`Download interrupted: ${abortSignal?.reason || "aborted"}`);
      err._interrupted = true;
      fail(err, false);
    };
    if (abortSignal) {
      if (abortSignal.aborted) {
        onAbort();
        return;
      }
      abortSignal.addEventListener("abort", onAbort, { once: true });
    }

    const cleanupAbortListener = () => {
      if (abortSignal) {
        abortSignal.removeEventListener("abort", onAbort);
      }
    };

    const armStallTimer = (currentUrl, getBytes) => {
      clearStallTimer();
      if (!Number.isFinite(stallTimeoutMs) || stallTimeoutMs <= 0) return;
      stallTimer = setTimeout(() => {
        const stallErr = new Error(
          `Download stalled for ${stallTimeoutMs}ms with no data progress at ${currentUrl} (received ${getBytes()} bytes)`
        );
        fail(stallErr, true);
      }, stallTimeoutMs);
      if (typeof stallTimer.unref === "function") stallTimer.unref();
    };

    const startRequest = (currentUrl, redirectsLeft, activeResumeBytes) => {
      let req;
      let timedOut = false;
      let attemptBytes = 0;
      const reqHeaders = activeResumeBytes > 0 ? { Range: `bytes=${activeResumeBytes}-` } : {};
      armStallTimer(currentUrl, () => activeResumeBytes + attemptBytes);

      try {
        req = invokeHttpGet(httpGet, currentUrl, reqHeaders, (res) => {
          activeRes = res;
          const status = res.statusCode || 0;
          if (REDIRECT_STATUS_CODES.has(status)) {
            clearStallTimer();
            const loc = res.headers?.location;
            res.resume();
            if (!loc) {
              cleanupAbortListener();
              return fail(new Error(`HTTP ${status} redirect missing Location header for ${currentUrl}`), false);
            }
            if (redirectsLeft <= 0) {
              cleanupAbortListener();
              return fail(new Error(`Exceeded maximum redirects (${maxRedirects}) downloading ${url}`), false);
            }
            startRequest(new URL(loc, currentUrl).toString(), redirectsLeft - 1, activeResumeBytes);
            return;
          }

          if (status === 416 && activeResumeBytes > 0) {
            clearStallTimer();
            res.resume();
            removePartFileSafe(partPath);
            cleanupAbortListener();
            const err = new Error(`HTTP 416 Range Not Satisfiable for ${currentUrl}; restarting from byte 0`);
            err._resetPart = true;
            return fail(err, true);
          }

          if (status < 200 || status >= 300) {
            clearStallTimer();
            res.resume();
            cleanupAbortListener();
            const retryable = status >= 500 || status === 429 || status === 408;
            return fail(new Error(`Failed to download ${currentUrl}: HTTP ${status} ${res.statusMessage || ""}`.trim()), retryable);
          }

          const rawLen = res.headers?.["content-length"];
          const contentLength =
            rawLen && /^\d+$/.test(String(rawLen).trim()) ? Number.parseInt(String(rawLen).trim(), 10) : null;

          let baseOffset = 0;
          let expectedTotalBytes = contentLength;
          let writeFlags = "w";

          if (status === 206 && activeResumeBytes > 0) {
            const parsedRange = parseContentRangeHeader(res.headers?.["content-range"]);
            if (parsedRange && parsedRange.start !== activeResumeBytes) {
              clearStallTimer();
              res.resume();
              removePartFileSafe(partPath);
              cleanupAbortListener();
              const rangeErr = new Error(
                `Server returned mismatched Content-Range start ${parsedRange.start} (expected ${activeResumeBytes})`
              );
              rangeErr._resetPart = true;
              return fail(rangeErr, true);
            }
            baseOffset = activeResumeBytes;
            writeFlags = "a";
            if (parsedRange && parsedRange.total !== null) {
              expectedTotalBytes = parsedRange.total;
            } else if (contentLength !== null) {
              expectedTotalBytes = activeResumeBytes + contentLength;
            } else {
              expectedTotalBytes = null;
            }
          }

          let resEnded = false;
          let outFinished = false;
          const out = fs.createWriteStream(partPath, { flags: writeFlags });
          activeOut = out;
          outClosed = false;

          const totalReceived = () => baseOffset + attemptBytes;
          const failStream = (fallbackMessage, detail) => {
            if (settled) return;
            cleanupAbortListener();
            if (expectedTotalBytes !== null && expectedTotalBytes > 0 && totalReceived() < expectedTotalBytes) {
              fail(formatTruncatedError(currentUrl, totalReceived(), expectedTotalBytes, detail), true);
              return;
            }
            fail(new Error(fallbackMessage), true);
          };

          res.on("data", (chunk) => {
            attemptBytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
            armStallTimer(currentUrl, totalReceived);
          });
          res.on("end", () => {
            resEnded = true;
            clearStallTimer();
          });
          res.on("aborted", () =>
            failStream(`Download stream aborted for ${currentUrl} after ${totalReceived()} bytes`, "stream aborted")
          );
          res.on("error", (err) => failStream(`Download stream error for ${currentUrl}: ${err.message}`, err.message));
          res.on("close", () => {
            if (!settled && (res.complete === false || !resEnded)) {
              failStream(
                `Download stream closed prematurely for ${currentUrl} after ${totalReceived()} bytes`,
                "connection closed prematurely"
              );
            }
          });
          out.on("error", (err) => {
            cleanupAbortListener();
            fail(new Error(`Failed writing download to "${partPath}": ${err.message}`), false);
            res.destroy();
          });
          out.on("finish", () => {
            outFinished = true;
          });
          out.on("close", () => {
            outClosed = true;
            clearStallTimer();
            if (settled) return;
            cleanupAbortListener();
            if (!outFinished) {
              return fail(new Error(`Download write stream closed unexpectedly for ${currentUrl}`), true);
            }
            const total = totalReceived();
            if (expectedTotalBytes !== null && expectedTotalBytes > 0 && total !== expectedTotalBytes) {
              const err =
                total < expectedTotalBytes
                  ? formatTruncatedError(currentUrl, total, expectedTotalBytes)
                  : new Error(`Download size mismatch for ${currentUrl}: received ${total} of ${expectedTotalBytes} bytes`);
              return fail(err, total < expectedTotalBytes);
            }
            if (total === 0) {
              return fail(new Error(`Downloaded 0 bytes from ${currentUrl}`), false);
            }
            try {
              fs.renameSync(partPath, resolvedDest);
              settled = true;
              resolve({
                path: resolvedDest,
                bytesWritten: total,
                expectedBytes: expectedTotalBytes,
                resumedFromBytes: baseOffset
              });
            } catch (err) {
              fail(new Error(`Failed finalizing download "${resolvedDest}": ${err.message}`), false);
            }
          });
          res.pipe(out);
        });
        activeReq = req;
      } catch (err) {
        cleanupAbortListener();
        fail(new Error(`Failed initiating download for ${currentUrl}: ${err.message}`), false);
        return;
      }

      req.setTimeout?.(timeoutMs, () => {
        timedOut = true;
        cleanupAbortListener();
        const timeoutErr = new Error(`Timed out after ${timeoutMs}ms downloading ${currentUrl}`);
        fail(timeoutErr, true);
        req.destroy(timeoutErr);
      });
      req.on?.("error", (err) => {
        if (settled) return;
        cleanupAbortListener();
        if (!timedOut) {
          fail(new Error(`Network error downloading ${currentUrl}: ${err.message}`), true);
        }
      });
    };

    startRequest(url.trim(), maxRedirects, resumeFromBytes);
  });
}

/**
 * Download a remote file over HTTP(S) with Range resume, stall-timeout retries, and SIGINT/SIGTERM cleanup.
 */
export async function downloadFileAtomic(
  url,
  destPath,
  {
    maxRedirects = 10,
    timeoutMs = 600000,
    stallTimeoutMs = DEFAULT_STALL_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    httpGet = defaultHttpGet
  } = {}
) {
  if (typeof url !== "string" || !url.trim()) {
    throw new TypeError("downloadFileAtomic requires a non-empty URL");
  }
  if (typeof destPath !== "string" || !destPath.trim()) {
    throw new TypeError("downloadFileAtomic requires a non-empty destPath");
  }

  const resolvedDest = path.resolve(destPath);
  const partPath = `${resolvedDest}.part`;
  fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });

  const abortController = new AbortController();
  const onSigInt = () => abortController.abort("SIGINT");
  const onSigTerm = () => abortController.abort("SIGTERM");
  process.once("SIGINT", onSigInt);
  process.once("SIGTERM", onSigTerm);

  const retries = Number.isInteger(maxRetries) && maxRetries >= 0 ? maxRetries : DEFAULT_MAX_RETRIES;
  let lastError = null;

  try {
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      let resumeFromBytes = 0;
      if (fs.existsSync(partPath)) {
        try {
          const stat = fs.statSync(partPath);
          if (stat.isFile() && stat.size > 0) {
            resumeFromBytes = stat.size;
          } else {
            removePartFileSafe(partPath);
          }
        } catch {
          removePartFileSafe(partPath);
        }
      }

      try {
        return await runSingleDownloadAttempt(url, resolvedDest, partPath, {
          maxRedirects,
          timeoutMs,
          stallTimeoutMs,
          httpGet,
          resumeFromBytes,
          abortSignal: abortController.signal
        });
      } catch (err) {
        lastError = err;
        if (err?._interrupted || abortController.signal.aborted) {
          removePartFileSafe(partPath);
          throw err;
        }
        if (!err?._retryable || attempt >= retries) {
          removePartFileSafe(partPath);
          throw err;
        }
      }
    }
    removePartFileSafe(partPath);
    throw lastError || new Error(`Failed downloading ${url}`);
  } finally {
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
  }
}
