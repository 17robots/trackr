import { clerkMiddleware } from '@clerk/nextjs/server'
import { NextRequest, NextResponse } from 'next/server'

export default clerkMiddleware((_, req: NextRequest) => {
  const headers = new Headers(req.headers)
  headers.set('x-current-path', req.nextUrl.pathname)
  return NextResponse.next({headers})
})

export const config = {
  matcher: [ '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)', '/(api|trpc)(.*)', ],
}
