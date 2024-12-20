import { Button } from "@/components/ui/button";
import { getContainers } from "@/server/queries";
import { SignInButton, SignedIn, SignedOut, UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
export default async function Home() {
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
          <div className="flex gap-2 p-2">
            {containers.map(i => <div key={i.id} className="h-auto
              px-4
              py-2
              border
              border-input
              bg-background
              shadow-sm
              hover:bg-accent
              hover:text-accent-foreground
              inline-flex
              items-center
              justify-center
              gap-2
              whitespace-nowrap
              rounded-md
              text-sm
              font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0">{i.name}</div>)}
            <Button className="h-auto" variant="outline">New Container</Button>
          </div>
        </SignedIn>
        <SignedOut>
          Please sign in to see your containers
        </SignedOut>
      </div>
    </div>
  );
}
