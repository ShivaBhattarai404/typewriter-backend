import pg from 'pg'
import { config } from './config.js'

const { Pool } = pg

if (!config.databaseUrl) {
  throw new Error('DATABASE_URL is required')
}

export const pool = new Pool({
  connectionString: config.databaseUrl,
})

export async function query(text, params = []) {
  return pool.query(text, params)
}

export async function tx(fn) {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const result = await fn(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

export async function withUserSession(userId, fn) {
  return tx(async (client) => {
    await client.query(`select set_config('app.user_id', $1, true)`, [userId])
    return fn(client)
  })
}
