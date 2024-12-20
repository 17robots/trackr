import 'server-only'
import { db } from '@/db/drizzle'
import { container, profile } from '@/db/schema'
import { eq } from 'drizzle-orm'

export async function createProfile(id: string) {
  return await db.insert(profile).values({
    userid: id,
  }).returning()
}

export async function getContainers(id: string) {
  return await db.select().from(container).where(eq(container.owner, id))
}
