'use client'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '../ui/form'
import { Button } from '../ui/button'
import { useForm } from 'react-hook-form'
import { Input } from '../ui/input'
import { ReactNode, useState } from 'react'
import { newContainerFormSchema } from '@/app/_schemas'
import { newContainerFormSubmit } from '@/app/_actions'

function NewContainerForm({ isDialogOpen, setIsDialogOpen }: { isDialogOpen: boolean | undefined, setIsDialogOpen: (open: boolean) => void }) {
  const form = useForm<z.infer<typeof newContainerFormSchema>>({
    resolver: zodResolver(newContainerFormSchema),
    defaultValues: {
      containerName: '',
    }
  })
  return (
    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
      <DialogContent className='sm:max-w-[425px]'>
        <DialogHeader>
          <DialogTitle>New Container</DialogTitle>
          <DialogDescription>Add a New Container</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(async (data: z.infer<typeof newContainerFormSchema>) => {
            await newContainerFormSubmit(data)
            window.location.reload()
          })} className='grid gap-4 py-4'>
            <div className='items-center'>
              <FormField control={form.control} name='containerName' render={({ field }) => (
                <FormItem>
                  <FormLabel>Container Name</FormLabel>
                  <FormControl>
                    <Input placeholder='New Name' {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <DialogFooter>
              <Button type='submit'>Create</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}

export default function NewContainerFormButton({ className, children }: { className: string, children: ReactNode }) {
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  return (
    <div>
      <Button className={className} onClick={() => setIsDialogOpen(true)}>{children}</Button>
      <NewContainerForm isDialogOpen={isDialogOpen} setIsDialogOpen={setIsDialogOpen} />
    </div>
  )
}
