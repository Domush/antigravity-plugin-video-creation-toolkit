import fs from "node:fs";
import { MediaSecurityError } from "./studio-media.js";

const MAX_UNBUFFERED_MEDIA_BYTES = 64 * 1024 * 1024;
export const MAX_STREAM_RANGE_BYTES = 2 * 1024 * 1024;

/**
 * Parse a single HTTP `Range` header (`bytes=...`) against `totalSize`.
 * Returns `{ kind: "full" }`, `{ kind: "partial", start, end }`, or `{ kind: "unsatisfiable" }`.
 */
export function parseByteRangeHeader(rangeHeader, totalSize, { maxOpenRangeBytes = null } = {}) {
  if (typeof rangeHeader !== "string" || !rangeHeader.trim()) {
    return { kind: "full" };
  }
  if (!Number.isSafeInteger(totalSize) || totalSize <= 0) {
    return { kind: "unsatisfiable" };
  }

  const match = /^bytes\s*=\s*(.+)$/i.exec(rangeHeader.trim());
  if (!match) {
    return { kind: "unsatisfiable" };
  }

  const spec = match[1].trim();
  if (!spec || spec.includes(",")) {
    return { kind: "unsatisfiable" };
  }

  const rangeParts = /^(\d*)-(\d*)$/.exec(spec);
  if (!rangeParts) {
    return { kind: "unsatisfiable" };
  }

  const [, startStr, endStr] = rangeParts;
  if (!startStr && !endStr) {
    return { kind: "unsatisfiable" };
  }

  if (!startStr) {
    const suffixLength = Number(endStr);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return { kind: "unsatisfiable" };
    }
    const start = Math.max(0, totalSize - suffixLength);
    return { kind: "partial", start, end: totalSize - 1 };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return { kind: "unsatisfiable" };
  }

  if (!endStr) {
    const cappedEnd =
      Number.isSafeInteger(maxOpenRangeBytes) && maxOpenRangeBytes > 0
        ? Math.min(totalSize - 1, start + maxOpenRangeBytes - 1)
        : totalSize - 1;
    return { kind: "partial", start, end: cappedEnd };
  }

  const end = Number(endStr);
  if (!Number.isSafeInteger(end) || start > end) {
    return { kind: "unsatisfiable" };
  }

  return { kind: "partial", start, end: Math.min(end, totalSize - 1) };
}

/**
 * Stream a resolved media file over HTTP with `Accept-Ranges` and `206 Partial Content` support.
 */
export function streamSafeMediaResponse(req, res, resolved, baseSecurityHeaders = {}, rangeOverride = null) {
  const totalSize = resolved.sizeBytes;
  const rawRange = req.headers?.range || rangeOverride;
  const parsed = parseByteRangeHeader(rawRange, totalSize, { maxOpenRangeBytes: MAX_STREAM_RANGE_BYTES });
  const hasQueryRange = typeof rangeOverride === "string" && rangeOverride.trim().length > 0;
  const hasVersionToken = typeof req.url === "string" && /[?&]v=[^&]+/.test(req.url);
  const commonHeaders = {
    ...baseSecurityHeaders,
    "Accept-Ranges": "bytes",
    "Vary": "Range",
    "Cache-Control": hasQueryRange && hasVersionToken ? "private, max-age=300" : "no-store"
  };

  if (parsed.kind === "unsatisfiable") {
    res.writeHead(416, {
      ...commonHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Range": `bytes */${totalSize}`
    });
    res.end(req.method === "HEAD" ? undefined : JSON.stringify({ error: "Range Not Satisfiable" }));
    return;
  }

  const isPartial = parsed.kind === "partial";
  const status = isPartial ? 206 : 200;
  const contentLength = isPartial ? parsed.end - parsed.start + 1 : totalSize;
  const headers = {
    ...commonHeaders,
    "Content-Type": resolved.contentType,
    "Content-Length": String(contentLength)
  };
  if (isPartial) {
    headers["Content-Range"] = `bytes ${parsed.start}-${parsed.end}/${totalSize}`;
  }

  res.writeHead(status, headers);
  if (req.method === "HEAD" || contentLength === 0) {
    res.end();
    return;
  }

  const streamOpts = isPartial ? { start: parsed.start, end: parsed.end } : undefined;
  const stream = fs.createReadStream(resolved.filePath, streamOpts);
  const cleanup = () => {
    if (!stream.destroyed) {
      stream.destroy();
    }
  };
  res.once("close", cleanup);
  req.once?.("aborted", cleanup);
  stream.once("error", (err) => {
    res.removeListener("close", cleanup);
    req.removeListener?.("aborted", cleanup);
    if (!res.destroyed) {
      res.destroy(err);
    }
  });
  stream.pipe(res);
}

/**
 * Build an unbuffered HTTP response object (`{ status, contentType, body, headers }`)
 * for SidecarApp `/api/media` requests with optional HTTP Range support.
 */
export function buildUnbufferedMediaResponse(resolved, rangeHeader, baseSecurityHeaders = {}) {
  const totalSize = resolved.sizeBytes;
  const parsedRange = parseByteRangeHeader(rangeHeader, totalSize);
  if (parsedRange.kind === "unsatisfiable") {
    return {
      status: 416,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "Range Not Satisfiable" }),
      headers: {
        ...baseSecurityHeaders,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes */${totalSize}`,
        "Cache-Control": "no-store"
      }
    };
  }

  if (parsedRange.kind === "partial") {
    const length = parsedRange.end - parsedRange.start + 1;
    if (length > MAX_UNBUFFERED_MEDIA_BYTES) {
      throw new MediaSecurityError(
        "Requested media slice exceeds 64 MB unbuffered limit; use HTTP Range streaming",
        413
      );
    }
    const chunk = Buffer.allocUnsafe(length);
    const fd = fs.openSync(resolved.filePath, "r");
    let totalRead = 0;
    try {
      while (totalRead < length) {
        const read = fs.readSync(fd, chunk, totalRead, length - totalRead, parsedRange.start + totalRead);
        if (read <= 0) break;
        totalRead += read;
      }
    } finally {
      fs.closeSync(fd);
    }
    const body = totalRead === length ? chunk : chunk.subarray(0, totalRead);
    return {
      status: 206,
      contentType: resolved.contentType,
      body,
      headers: {
        ...baseSecurityHeaders,
        "Accept-Ranges": "bytes",
        "Content-Length": String(body.length),
        "Content-Range": `bytes ${parsedRange.start}-${parsedRange.start + Math.max(0, body.length - 1)}/${totalSize}`,
        "Cache-Control": "no-store"
      }
    };
  }

  if (totalSize > MAX_UNBUFFERED_MEDIA_BYTES) {
    throw new MediaSecurityError(
      "Media file exceeds 64 MB unbuffered limit; use HTTP Range streaming or ?range=bytes=...",
      413
    );
  }

  return {
    status: 200,
    contentType: resolved.contentType,
    body: fs.readFileSync(resolved.filePath),
    headers: {
      ...baseSecurityHeaders,
      "Accept-Ranges": "bytes",
      "Content-Length": String(totalSize),
      "Cache-Control": "no-store"
    }
  };
}
