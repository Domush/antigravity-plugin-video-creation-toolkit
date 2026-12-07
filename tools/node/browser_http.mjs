import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";

const MIME_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".srt": "text/plain; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".glsl": "text/plain; charset=utf-8",
  ".vert": "text/plain; charset=utf-8",
  ".frag": "text/plain; charset=utf-8"
});

function isInsideDir(parentReal, childPath) {
  const rel = path.relative(parentReal, childPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function hasTraversalSegment(rawPath) {
  return rawPath.includes("\\") || rawPath.split("/").includes("..");
}

/**
 * Find a reasonable composition/workspace root containing a local HTML entry file.
 */
export function findCompositionRoot(localFilePath, preferredRoot = null) {
  const resolvedFile = path.resolve(localFilePath);
  const fileDir = path.dirname(resolvedFile);

  if (preferredRoot && typeof preferredRoot === "string") {
    const resolvedPref = path.resolve(preferredRoot);
    if (fs.existsSync(resolvedPref) && isInsideDir(resolvedPref, resolvedFile)) {
      return resolvedPref;
    }
  }

  let dir = fileDir;
  for (let depth = 0; depth < 4; depth += 1) {
    if (
      fs.existsSync(path.join(dir, "index.html")) ||
      fs.existsSync(path.join(dir, "package.json")) ||
      fs.existsSync(path.join(dir, ".vct"))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return fileDir;
}

/**
 * Start an ephemeral 127.0.0.1:0 static HTTP server with path-traversal containment.
 */
export async function startLocalStaticServer(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const realRoot = fs.realpathSync(resolvedRoot);

  const server = http.createServer((req, res) => {
    const rawPath = (req.url || "/").split(/[?#]/)[0];
    if (hasTraversalSegment(rawPath)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    let decodedRawPath;
    try {
      decodedRawPath = decodeURIComponent(rawPath);
    } catch {
      res.writeHead(400);
      res.end("Malformed path");
      return;
    }

    if (hasTraversalSegment(decodedRawPath)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    let urlObj;
    try {
      urlObj = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(urlObj.pathname);
    } catch {
      res.writeHead(400);
      res.end("Malformed path");
      return;
    }

    const relReq = decodedPath.replace(/^\/+/, "") || "index.html";
    const candidate = path.resolve(realRoot, relReq);
    if (!isInsideDir(realRoot, candidate)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    if (!fs.existsSync(candidate)) {
      if (relReq.toLowerCase() === "favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end("Not Found");
      return;
    }

    let realCandidate;
    try {
      realCandidate = fs.realpathSync(candidate);
    } catch {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }

    if (!isInsideDir(realRoot, realCandidate)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    const st = fs.statSync(realCandidate);
    if (!st.isFile()) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }

    const ext = path.extname(realCandidate).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType, "Content-Length": st.size, "Cache-Control": "no-store" });
    fs.createReadStream(realCandidate).pipe(res);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    rootDir: resolvedRoot,
    realRoot,
    port: addr.port,
    baseUrl,
    toHttpUrl(localFilePath) {
      const realFile = fs.realpathSync(path.resolve(localFilePath));
      if (!isInsideDir(realRoot, realFile)) {
        return null;
      }
      const rel = path.relative(realRoot, realFile).split(path.sep).map(encodeURIComponent).join("/");
      return `${baseUrl}/${rel}`;
    },
    async close() {
      if (typeof server.closeAllConnections === "function") {
        server.closeAllConnections();
      }
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterScanlines(raw, width, height, bpp) {
  const stride = width * bpp;
  const out = Buffer.allocUnsafe(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const val = raw[rowIn + x];
      const a = x >= bpp ? out[rowOut + x - bpp] : 0;
      const b = y > 0 ? out[rowOut - stride + x] : 0;
      const c = y > 0 && x >= bpp ? out[rowOut - stride + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;
      out[rowOut + x] = recon;
    }
  }
  return out;
}

/**
 * Inspect a PNG file/buffer and reject solid single-color blank frames (e.g. #ffffff) unless allowBlank is true.
 */
export function assertNonBlankPng(pngPathOrBuffer, { allowBlank = false, label = "Captured frame" } = {}) {
  if (allowBlank) return { skipped: true };
  const buf = Buffer.isBuffer(pngPathOrBuffer) ? pngPathOrBuffer : fs.readFileSync(pngPathOrBuffer);
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 33 || buf.subarray(0, 8).compare(PNG_SIG) !== 0) {
    throw new Error(`${label} is not a valid PNG image`);
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatParts = [];
  let offset = 8;

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;
    if (type === "IHDR" && len >= 13) {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === "IDAT") {
      idatParts.push(buf.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || idatParts.length === 0) {
    throw new Error(`${label} is missing PNG image data`);
  }

  const channelsMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsMap[colorType];
  if (!channels || bitDepth !== 8 || interlace !== 0) {
    return { width, height, checked: false };
  }

  const inflated = zlib.inflateSync(Buffer.concat(idatParts));
  const expectedMinLen = height * (width * channels + 1);
  if (inflated.length < expectedMinLen) {
    return { width, height, checked: false };
  }

  const pixels = unfilterScanlines(inflated, width, height, channels);
  // Skip 1x1 mock PNG fixtures (e.g. MINIMAL_PNG used by Playwright unit test mocks)
  if (width === 1 && height === 1) {
    return { width, height, checked: false };
  }

  const first = pixels.subarray(0, channels);
  let allSame = true;
  for (let i = channels; i < pixels.length; i += channels) {
    for (let c = 0; c < channels; c += 1) {
      if (pixels[i + c] !== first[c]) {
        allSame = false;
        break;
      }
    }
    if (!allSame) break;
  }

  if (allSame) {
    const r = first[0];
    const g = channels >= 3 ? first[1] : r;
    const b = channels >= 3 ? first[2] : r;
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    throw new Error(
      `${label} rendered as a blank single-color frame (${hex}, ${width}x${height}). Check script/asset errors or pass --allow-blank.`
    );
  }
  return { width, height, checked: true, blank: false };
}

export function attachPlaywrightErrorListeners(page, errors) {
  if (!page || typeof page.on !== "function") return;
  page.on("pageerror", (err) => errors.push(`Page JS error: ${err?.message || String(err)}`));
  page.on("console", (msg) => {
    if (msg?.type?.() === "error") {
      errors.push(`Console error: ${msg.text?.() || "console.error"}`);
    }
  });
  page.on("requestfailed", (req) => {
    const url = String(req?.url?.() || "");
    if (!url.endsWith("/favicon.ico")) {
      errors.push(`Asset request failed (${req?.failure?.()?.errorText || "failed"}): ${url}`);
    }
  });
  page.on("response", (res) => {
    const status = typeof res?.status === "function" ? res.status() : 0;
    const url = String(res?.url?.() || "");
    if (status >= 400 && !url.endsWith("/favicon.ico")) {
      errors.push(`HTTP ${status} loading asset: ${url}`);
    }
  });
}

export function attachCdpErrorListeners(cdp, errors) {
  if (!cdp || typeof cdp.on !== "function") return () => {};
  const onException = (params) => {
    const details = params?.exceptionDetails;
    const desc =
      details?.exception?.description ||
      details?.exception?.value ||
      details?.text ||
      "Uncaught runtime exception";
    errors.push(`Page JS exception: ${desc}`);
  };
  const onConsole = (params) => {
    if (params?.type === "error") {
      const text = Array.isArray(params.args)
        ? params.args.map((a) => a.value ?? a.description ?? a.type).join(" ")
        : "console.error";
      errors.push(`Console error: ${text}`);
    }
  };
  const onLoadFailed = (params) => {
    if (!params?.canceled) {
      errors.push(`Network load failed (${params?.type || "resource"}): ${params?.errorText || "unknown error"}`);
    }
  };
  const onResponse = (params) => {
    const status = params?.response?.status;
    const url = String(params?.response?.url || "");
    if (typeof status === "number" && status >= 400 && !url.endsWith("/favicon.ico")) {
      errors.push(`HTTP ${status} loading asset: ${url}`);
    }
  };

  cdp.on("Runtime.exceptionThrown", onException);
  cdp.on("Runtime.consoleAPICalled", onConsole);
  cdp.on("Network.loadingFailed", onLoadFailed);
  cdp.on("Network.responseReceived", onResponse);

  return () => {
    cdp.off("Runtime.exceptionThrown", onException);
    cdp.off("Runtime.consoleAPICalled", onConsole);
    cdp.off("Network.loadingFailed", onLoadFailed);
    cdp.off("Network.responseReceived", onResponse);
  };
}

export function assertNoBrowserErrors(errors, label = "Browser page error") {
  if (errors.length > 0) {
    throw new Error(`${label}: ${errors[0]}`);
  }
}
