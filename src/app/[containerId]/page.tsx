import AddItemButton from "@/components/app/add-item-form"
import ContainerGrid from "@/components/app/container-grid"
import { RenameContainerForm } from "@/components/app/rename-container-form"
import TrashContainerButton from "@/components/app/trash-container"
import { getContainer } from "@/server/queries"
import { auth } from "@clerk/nextjs/server"
import Link from "next/link"

export default async function Page({ params }: { params: Promise<{ containerId: string }> }) {
  const container = (await getContainer((await params).containerId))[0]
  const href = `/${container.owner === (await auth()).userId ? '' : container.owner}`
  return (
    <>
      <div className='flex gap-2 items-center'>
        <Link href={href}>Back</Link>
        <RenameContainerForm name={container.name!} id={container.id} />
        <TrashContainerButton redirectUrl={href} id={container.id}>Move To Trash</TrashContainerButton>
      </div>
      <ContainerGrid />
      <AddItemButton id={container.id}/>
    </>
  )
}
