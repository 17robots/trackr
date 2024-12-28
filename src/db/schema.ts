import { sql } from 'drizzle-orm'
import { boolean, integer, pgTable, uuid, varchar } from 'drizzle-orm/pg-core'
const prefix = 'trackr'

export const profile = pgTable(`${prefix}_profiles`, {
  userid: varchar("userid", { length: 256 }).primaryKey(),
  theme: varchar("theme", { length: 256 }).notNull().default('default'),
})

export const container = pgTable(`${prefix}_containers`, {
  id: uuid('id').primaryKey().defaultRandom(),
  owner: varchar('owner', { length: 256 }),
  name: varchar('name', { length: 256 }),
  trashed: boolean('trashed').default(false)
})

export const item = pgTable(`${prefix}_items`, {
  id: uuid('id').primaryKey().defaultRandom(),
  owner: varchar('owner', { length: 256 }),
  name: varchar('name', { length: 256 }),
  trashed: boolean('trashed').default(false),
  type: varchar('type', { length: 256 }),
  model: varchar('model', { length: 256 }).default(sql`NULL`),
  x: integer('x'),
  y: integer('y'),
  width: integer('width').default(1),
  height: integer('height').default(1),
})
