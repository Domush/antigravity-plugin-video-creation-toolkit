import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { formatToolResultMarkdown } from "./format.js";
import { TOOL_DEFINITIONS } from "./tool-schemas.js";
import { ttsDaemon as defaultTtsDaemon } from "./tts-daemon.js";

function sendJsonRpc(obj, writeOut) {
  writeOut(JSON.stringify(obj) + "\n");
}

function sendResponse(id, result, writeOut) {
  sendJsonRpc({ jsonrpc: "2.0", id, result }, writeOut);
}

function sendError(id, code, message, data, writeOut) {
  sendJsonRpc(
    {
      jsonrpc: "2.0",
      id,
      error: {
        code,
        message,
        ...(data !== undefined ? { data } : {})
      }
    },
    writeOut
  );
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertExistingDirectory(dirPath, paramName) {
  const resolved = path.resolve(dirPath);
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error(`Invalid params: ${paramName} directory does not exist: ${resolved}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Invalid params: ${paramName} is not a directory: ${resolved}`);
  }
  return resolved;
}

function resolveUriOrPath(rawValue, paramName) {
  const trimmed = rawValue.trim();
  if (/^file:\/\//i.test(trimmed)) {
    let fsPath;
    try {
      fsPath = fileURLToPath(trimmed);
    } catch (err) {
      throw new Error(`Invalid params: ${paramName} is malformed (${err.message})`);
    }
    return assertExistingDirectory(fsPath, paramName);
  }
  return assertExistingDirectory(trimmed, paramName);
}

/**
 * Resolve workspace directory from MCP initialize params (rootPath, file:// rootUri, or workspaceFolders).
 * Returns resolved path or null when none is specified.
 */
export function resolveInitializeRoot(params) {
  if (params?.rootPath !== undefined && params?.rootPath !== null) {
    if (typeof params.rootPath !== "string" || params.rootPath.trim().length === 0) {
      throw new Error("Invalid params: rootPath must be a non-empty string");
    }
    return assertExistingDirectory(params.rootPath.trim(), "rootPath");
  }

  if (params?.rootUri !== undefined && params?.rootUri !== null) {
    if (typeof params.rootUri !== "string" || params.rootUri.trim().length === 0) {
      throw new Error("Invalid params: rootUri must be a non-empty string");
    }
    let fsPath;
    try {
      fsPath = fileURLToPath(params.rootUri.trim());
    } catch (err) {
      throw new Error(`Invalid params: rootUri is malformed (${err.message})`);
    }
    return assertExistingDirectory(fsPath, "rootUri");
  }

  if (params?.workspaceFolders !== undefined && params?.workspaceFolders !== null) {
    if (!Array.isArray(params.workspaceFolders)) {
      throw new Error("Invalid params: workspaceFolders must be an array");
    }
    if (params.workspaceFolders.length > 0) {
      const first = params.workspaceFolders[0];
      if (typeof first === "string" && first.trim().length > 0) {
        return resolveUriOrPath(first, "workspaceFolders[0]");
      }
      if (isPlainObject(first)) {
        const candidate = first.uri ?? first.path ?? first.fsPath;
        if (typeof candidate === "string" && candidate.trim().length > 0) {
          return resolveUriOrPath(candidate, "workspaceFolders[0]");
        }
      }
      throw new Error("Invalid params: workspaceFolders[0] must be a valid URI or directory path");
    }
  }

  return null;
}

/**
 * Start the stdio JSON-RPC 2.0 MCP server loop.
 */
export function startMcpServer({
  store = null,
  closeStores = null,
  tools,
  pkgVersion,
  setCwd,
  setSessionId,
  ttsDaemon = defaultTtsDaemon,
  input = process.stdin,
  output = process.stdout
}) {
  const writeOut = (chunk) => output.write(chunk);
  const rl = readline.createInterface({ input, output, terminal: false });
  const inFlight = new Set();

  async function handleLine(line) {
    try {
      const trimmed = line.trim();
      if (!trimmed) return;

      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch (err) {
        sendError(null, -32700, "Parse error", String(err), writeOut);
        return;
      }

      if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
        sendError(null, -32600, "Invalid Request: expected JSON-RPC object", undefined, writeOut);
        return;
      }

      const { id, method, params } = msg;
      if (id === undefined || id === null) {
        return;
      }

      if (typeof method !== "string" || method.trim().length === 0) {
        sendError(id, -32600, "Invalid Request: method must be a non-empty string", undefined, writeOut);
        return;
      }

      try {
        switch (method) {
          case "initialize": {
            if (params !== undefined && !isPlainObject(params)) {
              sendError(id, -32602, "Invalid params: expected plain object", undefined, writeOut);
              break;
            }

            let resolvedRoot;
            try {
              resolvedRoot = resolveInitializeRoot(params);
            } catch (rootErr) {
              sendError(id, -32602, rootErr.message, undefined, writeOut);
              break;
            }
            if (resolvedRoot) {
              setCwd(resolvedRoot);
            }

            if (params?.sessionId !== undefined && params?.sessionId !== null) {
              if (typeof params.sessionId !== "string" || params.sessionId.trim().length === 0) {
                sendError(id, -32602, "Invalid params: sessionId must be a non-empty string", undefined, writeOut);
                break;
              }
              setSessionId(params.sessionId.trim());
            }

            sendResponse(
              id,
              {
                protocolVersion: "2024-11-05",
                capabilities: { tools: {} },
                serverInfo: {
                  name: "vct",
                  version: pkgVersion
                }
              },
              writeOut
            );
            break;
          }

          case "ping": {
            sendResponse(id, {}, writeOut);
            break;
          }

          case "tools/list": {
            sendResponse(id, { tools: TOOL_DEFINITIONS }, writeOut);
            break;
          }

          case "tools/call": {
            if (!params || typeof params !== "object" || Array.isArray(params)) {
              sendError(id, -32602, "Invalid params: expected object", undefined, writeOut);
              break;
            }
            const toolName = params.name;
            if (typeof toolName !== "string" || toolName.length === 0) {
              sendError(id, -32602, "Invalid params: name must be a non-empty string", undefined, writeOut);
              break;
            }
            if (!Object.hasOwn(tools, toolName) || typeof tools[toolName] !== "function") {
              sendError(id, -32601, `Unknown tool: ${toolName}`, undefined, writeOut);
              break;
            }
            const rawArgs = params.arguments;
            if (rawArgs !== undefined && (rawArgs === null || typeof rawArgs !== "object" || Array.isArray(rawArgs))) {
              sendError(id, -32602, "Invalid params: arguments must be a plain object", undefined, writeOut);
              break;
            }

            const toolArgs = rawArgs || {};
            const callSessionId = [
              toolArgs.sessionId,
              params._meta?.conversationId,
              params._meta?.sessionId,
              params.sessionId
            ].find((candidate) => typeof candidate === "string" && candidate.trim().length > 0);
            if (callSessionId) {
              setSessionId(callSessionId.trim());
            }

            try {
              const result = await tools[toolName](toolArgs);
              sendResponse(
                id,
                {
                  content: [
                    {
                      type: "text",
                      text: formatToolResultMarkdown(toolName, result)
                    }
                  ],
                  isError: false
                },
                writeOut
              );
            } catch (toolErr) {
              sendResponse(
                id,
                {
                  content: [
                    {
                      type: "text",
                      text: `Tool error (${toolName}): ${toolErr?.message || String(toolErr)}`
                    }
                  ],
                  isError: true
                },
                writeOut
              );
            }
            break;
          }

          default: {
            sendError(id, -32601, `Method not found: ${method}`, undefined, writeOut);
            break;
          }
        }
      } catch (handlerErr) {
        sendError(id, -32603, "Internal server error", String(handlerErr), writeOut);
      }
    } catch (listenerErr) {
      sendError(null, -32603, "Internal server error", String(listenerErr), writeOut);
    }
  }

  rl.on("line", (line) => {
    const task = handleLine(line).finally(() => {
      inFlight.delete(task);
    });
    inFlight.add(task);
  });

  let shuttingDown = false;

  const closeAllStores = () => {
    if (store && typeof store.close === "function") {
      store.close();
    }
    if (typeof closeStores === "function") {
      closeStores();
    }
  };

  const onProcessExit = () => {
    ttsDaemon.killSync();
    closeAllStores();
  };

  const cleanupProcessListeners = () => {
    process.off("exit", onProcessExit);
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
  };

  const handleSignalShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    cleanupProcessListeners();
    try {
      await ttsDaemon.stopServer();
    } catch {
      ttsDaemon.killSync();
    } finally {
      closeAllStores();
      process.exit(0);
    }
  };

  const onSigInt = () => {
    handleSignalShutdown();
  };

  const onSigTerm = () => {
    handleSignalShutdown();
  };

  rl.on("close", async () => {
    while (inFlight.size > 0) {
      await Promise.allSettled(Array.from(inFlight));
    }
    cleanupProcessListeners();
    try {
      await ttsDaemon.stopServer();
    } catch {
      ttsDaemon.killSync();
    } finally {
      closeAllStores();
    }
  });

  process.on("exit", onProcessExit);
  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);

  return rl;
}
