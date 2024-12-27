'use client'
import { renameContainerFormSchema } from '@/app/_schemas'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { useState } from 'react'
import { Form, FormControl, FormField, FormItem, FormMessage } from '../ui/form'
import { Input } from '../ui/input'
import { Button } from '../ui/button'
import { renameContainerFormSubmit } from '@/app/_actions'
export function RenameContainerForm({ name, id }: { name: string, id: string }) {
  const [editing, setEditing] = useState(false)
  const form = useForm<z.infer<typeof renameContainerFormSchema>>({
    resolver: zodResolver(renameContainerFormSchema),
    defaultValues: {
      containerName: name,
      id,
    }
  })
  return (
    <div>
      {editing && (
        <Form {...form}>
          <form onSubmit={form.handleSubmit(async (data: z.infer<typeof renameContainerFormSchema>) => {
            await renameContainerFormSubmit(data)
            window.location.reload()
          })} className='flex gap-1'>
            <FormField control={form.control} name='containerName' render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input placeholder='New Name' {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name='id' render={({ field }) => (
              <FormItem>
                <Input type='hidden' {...field} />
              </FormItem>
            )} />
            <div className='flex gap-1 items-center'>
              <Button type='submit'>Save</Button>
              <Button onClick={() => { form.reset(); setEditing(false) }}>Cancel</Button>
            </div>
          </form>
        </Form>
      )}
      {!editing && (
        <div className='flex gap-3 items-center'>
          {name}
          <Button onClick={() => setEditing(true)}>Rename</Button>
        </div>
      )}
    </div>
  )
}
