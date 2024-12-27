import { z } from 'zod'

export const newContainerFormSchema = z.object({
  containerName: z.string().min(1, "Please Enter A Value")
})

export const renameContainerFormSchema = z.object({
  containerName: z.string().min(1, "Please Enter A Value"),
  id: z.string(),
})

export const trashContainerFormSchema = z.object({
  id: z.string(),
})
