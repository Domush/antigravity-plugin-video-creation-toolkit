/**
 * Validate a consolidated MCP hub's `action` parameter fail-fast.
 * Throws a TypeError listing all allowed actions when missing, non-string, blank, or unknown.
 */
export function assertHubAction(toolName, action, validActions) {
  const allowed = Array.isArray(validActions) ? validActions : Array.from(validActions);
  if (typeof action !== "string" || !action.trim()) {
    throw new TypeError(
      `${toolName} requires an explicit action. Expected one of: ${allowed.join(", ")}.`
    );
  }
  const normalized = action.trim();
  if (!allowed.includes(normalized)) {
    throw new TypeError(
      `Unsupported ${toolName} action "${normalized}". Expected one of: ${allowed.join(", ")}.`
    );
  }
  return normalized;
}
