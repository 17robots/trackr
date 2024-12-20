import { createProfile } from "@/server/queries";

export const dynamic = 'force-dynamic'
export async function POST(request: Request) {
  const event = await request.json()
  switch(event.type) {
    case 'user.created':
      const profile = await createProfile(event.data.id)
      if(!profile) {}
      break
    default:
      console.log(event.type)
      break
  }
  return Response.json({message: 'hello'})
}
