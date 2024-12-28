'use client'

import { z } from 'zod'
import { useForm } from "react-hook-form"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog"
import { newItemFormSchema } from '@/app/_schemas'
import { zodResolver } from '@hookform/resolvers/zod'
import { Form, FormControl, FormField, FormItem, FormLabel } from '../ui/form'
import { Input } from '../ui/input'

function AddListDialog({ isDialogOpen, setIsDialogOpen, id }: { isDialogOpen: boolean | undefined, setIsDialogOpen: (open: boolean) => void, id: string }) {
  const form = useForm<z.infer<typeof newItemFormSchema>>({
    resolver: zodResolver(newItemFormSchema),
    defaultValues: {
      owner: '',
      name: '',
      x: -1,
      y: -1,
      type: '',
      model: '',
    },
  })
  return (
    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add New List</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <FormField control={form.control} name='name' render={({ field }) => (
            <FormItem>
              <FormLabel>Name</FormLabel>
              <FormControl>
                <Input placeholder='New Name' {...field} />
              </FormControl>
            </FormItem>
          )} />
        </Form>
      </DialogContent>
    </Dialog>
  )
}
