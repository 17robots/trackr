import NewContainerFormButton from "@/components/app/new-container-form";
import { getContainers } from "@/server/queries";
import { SignInButton, SignedIn, SignedOut, UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
export default async function Home() {
  const containerCss = "h-auto px-4 py-2 border border-input bg-background shadow-sm hover:bg-accent text-accent-foreground inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"
  const user = await auth()
  const containers = user ? await getContainers(user.userId!) : []
  return (
    <div>
      <div className="flex justify-between p-2">
        <h1>My Containers</h1>
        <SignedIn>
          <UserButton />
        </SignedIn>
        <SignedOut>
          <SignInButton />
        </SignedOut>
      </div>
      <div>
        <SignedIn>
          <div className='p-2'>
            <div className="flex gap-2 py-2">
              {containers.map(i => <Link key={i.id} href={`/${i.id}`} className={containerCss}>{i.name}</Link>)}
            </div>
            <NewContainerFormButton className={containerCss}>+ New Container</NewContainerFormButton>
          </div>
        </SignedIn>
        <SignedOut>
          Please sign in to see your containers
        </SignedOut>
      </div>
    </div>
  );
}
