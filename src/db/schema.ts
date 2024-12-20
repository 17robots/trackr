import { pgTable, uuid, varchar } from 'drizzle-orm/pg-core'
const prefix = 'trackr'

export const profile = pgTable(`${prefix}_profiles`, {
  userid: varchar("userid", { length: 256 }).primaryKey(),
  theme: varchar("theme", { length: 256 }).notNull().default('default'),
})

export const container = pgTable(`${prefix}_containers`, {
  id: uuid('id').primaryKey().defaultRandom(),
  owner: varchar('owner', { length: 256 }),
  name: varchar('name', { length: 256 }),
})
