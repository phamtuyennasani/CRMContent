import { Kysely, MysqlDialect, type Transaction } from 'kysely'
import { createPool, type PoolOptions } from 'mysql2'
import type { DB } from './schema.ts'

export type Database = Kysely<DB>
export type Tx = Transaction<DB>

export interface DatabaseOptions {
  connectionLimit?: number
}

/** Shared connection settings. Every connection reads and writes UTC and uses READ COMMITTED. */
export function connectionOptions(url: string): PoolOptions {
  return {
    uri: url,
    charset: 'utf8mb4_0900_ai_ci',
    timezone: 'Z',
    dateStrings: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    decimalNumbers: false,
  }
}

export function createDatabase(url: string, options: DatabaseOptions = {}): Database {
  const pool = createPool({
    ...connectionOptions(url),
    connectionLimit: options.connectionLimit ?? 10,
    waitForConnections: true,
    enableKeepAlive: true,
  })
  pool.on('connection', connection => {
    connection.query("SET time_zone = '+00:00', SESSION transaction_isolation = 'READ-COMMITTED'")
  })
  return new Kysely<DB>({ dialect: new MysqlDialect({ pool }) })
}

/** MySQL error number of a failed query, for example 1062 for a duplicate key. */
export function mysqlErrno(error: unknown): number | undefined {
  return typeof error === 'object' && error !== null && 'errno' in error && typeof error.errno === 'number'
    ? error.errno : undefined
}

export const ER_DUP_ENTRY = 1062
export const ER_LOCK_DEADLOCK = 1213
export const ER_NO_SUCH_TABLE = 1146

/** Run a transaction again from the start after a deadlock, as MySQL recommends. */
export async function withTransaction<T>(db: Database, work: (tx: Tx) => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction().execute(work)
    } catch (error) {
      if (mysqlErrno(error) !== ER_LOCK_DEADLOCK || attempt >= attempts) throw error
    }
  }
}
