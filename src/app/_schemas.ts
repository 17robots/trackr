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

export const newItemFormSchema = z.object({
  name: z.string().min(1, "Please enter a value"),
  owner: z.string(),
  type: z.string(),
  x: z.number(),
  y: z.number(),
  model: z.string().min(1, "Please select a value").optional(),
})
