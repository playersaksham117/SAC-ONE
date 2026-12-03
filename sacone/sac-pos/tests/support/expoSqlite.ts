/// <reference types="node" />
/**
 * expo-sqlite for the tests: the same calls on Node's own SQLite (node:sqlite), one in-memory
 * database per name. vitest.config.ts points `expo-sqlite` here.
 */
import { DatabaseSync } from 'node:sqlite';

type Bind = string | number | null;

export class NodeSqliteDatabase {
  readonly db: DatabaseSync;
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
  }
  async execAsync(source: string): Promise<void> {
    this.db.exec(source);
  }
  async runAsync(source: string, params: Bind[] = []): Promise<unknown> {
    return this.db.prepare(source).run(...params);
  }
  async getAllAsync<T>(source: string, params: Bind[] = []): Promise<T[]> {
    return this.db.prepare(source).all(...params) as T[];
  }
  async withTransactionAsync(task: () => Promise<void>): Promise<void> {
    this.db.exec('BEGIN');
    try {
      await task();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}

const open = new Map<string, NodeSqliteDatabase>();
export async function openDatabaseAsync(name: string): Promise<NodeSqliteDatabase> {
  let d = open.get(name);
  if (!d) { d = new NodeSqliteDatabase(); open.set(name, d); }
  return d;
}

/** The database a test's code opened under this name (to look at its rows). */
export function openedDatabase(name: string): NodeSqliteDatabase | undefined {
  return open.get(name);
}
