import 'server-only'
import { db } from '@/db/drizzle'
import { container, item, profile } from '@/db/schema'
import { and, asc, eq } from 'drizzle-orm'

export const createProfile = async (id: string) => await db.insert(profile).values({ userid: id, }).returning()

export const getContainers = async (id: string) => await db.select().from(container).where(and(eq(container.owner, id), eq(container.trashed, false)))
export const getContainer = async (id: string) => await db.select().from(container).where(eq(container.id, id)).limit(1)
export const addContainer = async (name: string, owner: string) => await db.insert(container).values({ name, owner, }).returning()
export const renameContainer = async (id: string, name: string) => await db.update(container).set({ name }).where(eq(container.id, id)).returning()
export const trashContainer = async (id: string) => await db.update(container).set({ trashed: true }).where(eq(container.id, id)).returning()
export const recoverContainer = async (id: string) => await db.update(container).set({ trashed: false }).where(eq(container.id, id)).returning()
export const deleteContainer = async (id: string) => { }

export const getItems = async (id: string) => await db.select().from(item).where(eq(item.owner, id)).orderBy(asc(item.order))
export const createItem = async (name: string, owner: string, order: number) => await db.insert(item).values({ name, owner, order }).returning()
export const growItemX = async (id: string) => { }
export const growItemY = async (id: string) => { }
