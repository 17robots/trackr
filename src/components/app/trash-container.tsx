'use client'

import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { ReactNode, useState } from "react"
import { Button } from "../ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog"
import { Form, FormField, FormItem } from "../ui/form"
import { useForm } from "react-hook-form"
import { trashContainerFormSchema } from '@/app/_schemas'
import { Input } from '../ui/input'
import { trashContainerFormSubmit } from '@/app/_actions'
import { useRouter } from 'next/navigation'

function TrashContainerDialog({ isDialogOpen, setIsDialogOpen, id, redirectUrl }: { isDialogOpen: boolean | undefined, setIsDialogOpen: (open: boolean) => void, id: string, redirectUrl: string }) {
  const router = useRouter()
  const form = useForm<z.infer<typeof trashContainerFormSchema>>({
    resolver: zodResolver(trashContainerFormSchema),
    defaultValues: {
      id,
    }
  })
  return (
    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Trash Container</DialogTitle>
        </DialogHeader>
        Do you want to move this container to the trash?
        <Form {...form}>
          <form onSubmit={form.handleSubmit(async (data: z.infer<typeof trashContainerFormSchema>) => {
            await trashContainerFormSubmit(data)
            router.push(redirectUrl)
          })}>
            <FormField name='id' render={({ field }) => (
              <FormItem>
                <Input type='hidden' {...field} />
              </FormItem>
            )} />
            <div className='flex gap-2'>
              <Button variant='destructive' type='submit'>Yes, Move To Trash</Button>
              <Button variant='outline' type='button' onClick={() => { form.reset(); setIsDialogOpen(false) }}>No, Cancel</Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}

export default function TrashContainerButton({ className, children, id, redirectUrl }: { className?: string | undefined, children: ReactNode, id: string, redirectUrl: string }) {
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  return (
    <div>
      <Button className={className} onClick={() => setIsDialogOpen(true)}>{children}</Button>
      <TrashContainerDialog id={id} redirectUrl={redirectUrl} isDialogOpen={isDialogOpen} setIsDialogOpen={setIsDialogOpen} />
    </div>
  )
}
