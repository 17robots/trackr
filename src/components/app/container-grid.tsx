'use client'
import { Responsive, WidthProvider } from 'react-grid-layout'
import { Card } from '../ui/card'

const ResponsiveGrid = WidthProvider(Responsive)

function ItemCard() {
  return (
    <Card className='h-full'>div Item Thing</Card>
  )
}

export default function ContainerGrid() {
  return (
    <ResponsiveGrid breakpoints={{ lg: window.innerWidth }} cols={{ lg: 12 }} rowHeight={30}>
      {['a', 'b', 'c'].map(i => <div className='p-0 m-0 text-center items-center' key={i} data-grid={{ x: 0, y: 0, w: 1, h: 1 }}><ItemCard /></div>)}
    </ResponsiveGrid>
  )
}

