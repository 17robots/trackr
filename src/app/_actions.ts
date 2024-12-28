'use server'
import { z } from 'zod'
import { newContainerFormSchema, newItemFormSchema, renameContainerFormSchema, trashContainerFormSchema } from './_schemas'
import { auth } from '@clerk/nextjs/server'
import { addContainer, renameContainer, trashContainer } from '@/server/queries'

export async function newContainerFormSubmit(data: z.infer<typeof newContainerFormSchema>) {
  const userId = await auth()
  if (!userId.userId) { return }
  return await addContainer(data.containerName, userId.userId)
}

export async function renameContainerFormSubmit(data: z.infer<typeof renameContainerFormSchema>) {
  const userId = await auth()
  if (!userId.userId) { return }
  return await renameContainer(data.id, data.containerName)
}

export async function trashContainerFormSubmit(data: z.infer<typeof trashContainerFormSchema>) {
  const userId = await auth()
  if (!userId.userId) { return }
  return await trashContainer(data.id)
}

export async function createItemFormSubmit(data: z.infer<typeof newItemFormSchema>) {
  const userId = await auth()
  if (!userId.userId) { return }
}
