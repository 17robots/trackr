'use client'

import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '../ui/command'
import { Button } from '../ui/button'
import { Calendar, ChartArea, FileText, List, SquareKanban } from 'lucide-react'
import { useState } from 'react'

function AddItemList({ isDialogOpen, setIsDialogOpen, id }: { isDialogOpen: boolean | undefined, setIsDialogOpen: (open: boolean) => void, id: string }) {
  return (
    <CommandDialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
      <CommandInput placeholder='Search for what to add...' />
      <CommandList>
        <CommandEmpty>No Items Found</CommandEmpty>
        <CommandGroup heading='All Items'>
          <CommandItem>
            <List />
            List
          </CommandItem>
          <CommandItem>
            <Calendar />
            Calendar
          </CommandItem>
          <CommandItem>
            <SquareKanban />
            Kanban
          </CommandItem>
          <CommandItem>
            <FileText />
            Document
          </CommandItem>
          <CommandItem>
            <ChartArea />
            Chart
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}

export default function AddItemButton({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type='button' onClick={() => setOpen(true)}>Add</Button>
      <AddItemList id={id} isDialogOpen={open} setIsDialogOpen={setOpen} />
    </>
  )
}
