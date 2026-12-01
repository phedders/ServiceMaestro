import { createRequire } from "node:module";
import type BetterSqlite3 from "better-sqlite3";

type DatabaseConstructor = typeof BetterSqlite3;
type DatabaseOptions = ConstructorParameters<DatabaseConstructor>[1];

const require = createRequire(import.meta.url);
const isBun = (process.versions as { bun?: string }).bun !== undefined;

/**
 * Bun's compiled executables cannot embed better-sqlite3's native addon, so a
 * Bun build uses the built-in bun:sqlite module instead. The small differences
 * used by this server (PRAGMA statements and readonly options) are adapted
 * here; Node keeps using better-sqlite3 unchanged.
 */
function bunDatabase(): DatabaseConstructor {
  const bunSqlite = require("bun:sqlite") as {
    Database: new (filename: string, options?: Record<string, unknown>) => {
      exec(sql: string): unknown;
      pragma(source: string): unknown;
    };
  };

  class BunDatabase extends bunSqlite.Database {
    constructor(filename: string, options?: DatabaseOptions) {
      super(filename, {
        readonly: options?.readonly,
        create: options?.fileMustExist === false ? false : undefined,
      });
    }

    pragma(source: string) {
      this.exec(`PRAGMA ${source}`);
      return this;
    }
  }

  return BunDatabase as unknown as DatabaseConstructor;
}

// Keep the Node module name dynamic so a Bun compile does not try to bundle the
// native addon. The Node runtime resolves better-sqlite3 from node_modules.
const nodeModule = "better-sqlite3";
const Database: DatabaseConstructor = isBun
  ? bunDatabase()
  : (require(nodeModule) as DatabaseConstructor);

export default Database;
