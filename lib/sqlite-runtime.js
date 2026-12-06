const FILTER_INSTALLED_SYMBOL = Symbol.for("vct.sqliteExperimentalWarningFiltered");

/**
 * Extract normalized warning type and message across all process.emitWarning overloads.
 */
function extractWarningDetails(warning, args) {
  const message =
    typeof warning === "string"
      ? warning
      : warning && typeof warning.message === "string"
        ? warning.message
        : "";

  let warningType = "";
  if (typeof args[0] === "string") {
    warningType = args[0];
  } else if (args[0] && typeof args[0] === "object" && typeof args[0].type === "string") {
    warningType = args[0].type;
  } else if (warning && typeof warning === "object" && typeof warning.name === "string") {
    warningType = warning.name;
  }

  return { warningType, message };
}

/**
 * Install a targeted process.emitWarning filter that drops ONLY Node's built-in
 * ExperimentalWarning for SQLite while forwarding all other warnings untouched.
 */
export function installSqliteWarningFilter() {
  if (process[FILTER_INSTALLED_SYMBOL]) {
    return;
  }
  process[FILTER_INSTALLED_SYMBOL] = true;

  const originalEmitWarning = process.emitWarning.bind(process);
  process.emitWarning = function filteredEmitWarning(warning, ...args) {
    const { warningType, message } = extractWarningDetails(warning, args);
    if (warningType === "ExperimentalWarning" && /\bSQLite\b/i.test(message)) {
      return;
    }
    return originalEmitWarning(warning, ...args);
  };
}

installSqliteWarningFilter();

// Load node:sqlite dynamically AFTER installing the warning filter so Node's
// module-load ExperimentalWarning is intercepted during evaluation rather than
// emitted during static ESM link/translate phase.
const sqliteModule = await import("node:sqlite");
export const { DatabaseSync } = sqliteModule;
