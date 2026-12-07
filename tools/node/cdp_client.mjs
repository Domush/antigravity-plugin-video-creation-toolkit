import { spawn } from "node:child_process";

/**
 * Wait briefly for a spawned child process to terminate after kill().
 */
export function waitForProcessExit(child, timeoutMs = 2000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let timer;
    const done = () => {
      clearTimeout(timer);
      child.removeListener("exit", done);
      resolve();
    };
    child.once("exit", done);
    timer = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
      } catch {
        // Ignore kill failures on already-exited child
      }
      done();
    }, timeoutMs);
  });
}

/**
 * Kill a child process and await short exit confirmation.
 */
export async function terminateBrowserProcess(child, timeoutMs = 2000) {
  if (!child) return;
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill();
    } catch {
      // Ignore if already exiting
    }
    await waitForProcessExit(child, timeoutMs);
  }
}

/**
 * Connect to a Chrome DevTools Protocol WebSocket endpoint with full teardown symmetry.
 */
export function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 0;
    let settled = false;
    let closed = false;
    const pending = new Map();
    const eventWaiters = new Map();
    const eventListeners = new Map();

    function rejectAllWaiters(err) {
      for (const [, entry] of pending) {
        entry.reject(err);
      }
      pending.clear();
      for (const [, list] of eventWaiters) {
        for (const waiter of list) {
          clearTimeout(waiter.timer);
          waiter.reject(err);
        }
      }
      eventWaiters.clear();
    }

    ws.addEventListener("open", () => {
      if (!settled) {
        settled = true;
        resolve({ send, waitForEvent, on, off, close });
      }
    });
    ws.addEventListener("error", (err) => {
      const failure = new Error(`CDP WebSocket error: ${err?.message || "connection failed"}`);
      rejectAllWaiters(failure);
      if (!settled) {
        settled = true;
        reject(failure);
      }
    });
    ws.addEventListener("close", () => {
      closed = true;
      rejectAllWaiters(new Error("CDP WebSocket closed"));
      if (!settled) {
        settled = true;
        reject(new Error("CDP WebSocket closed before connection opened"));
      }
    });
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id !== undefined) {
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(`CDP error (${msg.error.code}): ${msg.error.message}`));
        } else {
          entry.resolve(msg.result || {});
        }
      } else if (msg.method) {
        const listeners = eventListeners.get(msg.method);
        if (listeners && listeners.size > 0) {
          for (const listener of Array.from(listeners)) {
            listener(msg.params || {});
          }
        }
        if (eventWaiters.has(msg.method)) {
          const list = eventWaiters.get(msg.method);
          eventWaiters.delete(msg.method);
          for (const waiter of list) {
            clearTimeout(waiter.timer);
            waiter.resolve(msg.params || {});
          }
        }
      }
    });

    function send(method, params = {}) {
      if (closed || ws.readyState >= WebSocket.CLOSING) {
        return Promise.reject(new Error(`CDP WebSocket is closed (cannot send ${method})`));
      }
      nextId += 1;
      const id = nextId;
      return new Promise((res, rej) => {
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }

    function waitForEvent(method, timeoutMs = 30000) {
      if (closed || ws.readyState >= WebSocket.CLOSING) {
        return Promise.reject(new Error(`CDP WebSocket is closed (cannot wait for ${method})`));
      }
      return new Promise((res, rej) => {
        const waiter = { resolve: res, reject: rej, timer: null };
        waiter.timer = setTimeout(() => {
          const current = eventWaiters.get(method) || [];
          const filtered = current.filter((w) => w !== waiter);
          if (filtered.length > 0) eventWaiters.set(method, filtered);
          else eventWaiters.delete(method);
          rej(new Error(`Timed out waiting for CDP event ${method}`));
        }, timeoutMs);
        const list = eventWaiters.get(method) || [];
        list.push(waiter);
        eventWaiters.set(method, list);
      });
    }

    function on(method, handler) {
      if (typeof method !== "string" || typeof handler !== "function") return;
      let set = eventListeners.get(method);
      if (!set) {
        set = new Set();
        eventListeners.set(method, set);
      }
      set.add(handler);
    }

    function off(method, handler) {
      const set = eventListeners.get(method);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) eventListeners.delete(method);
    }

    function close() {
      closed = true;
      eventListeners.clear();
      rejectAllWaiters(new Error("CDP connection closed"));
      if (ws.readyState < WebSocket.CLOSING) {
        ws.close();
      }
    }
  });
}

/**
 * Evaluate a JS expression in the page context via CDP and fail fast on uncaught exceptions/rejections.
 */
export async function evaluateChecked(cdp, expression) {
  const res = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true
  });
  if (res?.exceptionDetails) {
    const details = res.exceptionDetails;
    const desc =
      details.exception?.description ||
      details.exception?.value ||
      details.text ||
      "Uncaught page evaluation exception";
    throw new Error(`Canvas scene JS error: ${desc}`);
  }
  return res;
}

/**
 * Launch a headless Chrome/Edge browser with CDP enabled, cleaning up the process on any startup error.
 */
export async function launchHeadlessCdpBrowser(browserBin, userDataDir, width, height) {
  const child = spawn(
    browserBin,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--use-gl=angle",
      "--enable-webgl",
      `--window-size=${width},${height}`,
      "about:blank"
    ],
    { stdio: ["ignore", "ignore", "pipe"], windowsHide: true }
  );

  try {
    const port = await new Promise((resolve, reject) => {
      let stderrBuf = "";
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        child.removeListener("error", onError);
        child.removeListener("exit", onExit);
        child.stderr?.removeListener("data", onStderr);
      };
      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const timer = setTimeout(
        () => fail(new Error(`Timed out starting headless browser (${stderrBuf.slice(0, 300)})`)),
        15000
      );
      const onError = (err) => {
        fail(new Error(`Failed to spawn headless browser "${browserBin}": ${err.message}`));
      };
      const onExit = (code) => {
        fail(new Error(`Browser exited early (${code}): ${stderrBuf.slice(0, 300)}`));
      };
      const onStderr = (chunk) => {
        if (settled) return;
        stderrBuf += chunk.toString("utf8");
        const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//i.exec(stderrBuf);
        if (m) {
          settled = true;
          cleanup();
          resolve(Number.parseInt(m[1], 10));
        }
      };
      child.once("error", onError);
      child.once("exit", onExit);
      child.stderr.on("data", onStderr);
    });

    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    if (!res.ok) {
      throw new Error(`Failed to query headless browser CDP targets (HTTP ${res.status})`);
    }
    const targets = await res.json();
    const pageTarget = Array.isArray(targets)
      ? targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl)
      : null;
    if (!pageTarget) {
      throw new Error("Could not locate headless browser page target via CDP");
    }
    return { child, wsUrl: pageTarget.webSocketDebuggerUrl };
  } catch (err) {
    await terminateBrowserProcess(child);
    throw err;
  }
}
