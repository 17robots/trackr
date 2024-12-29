'use client'
import { Responsive, WidthProvider } from 'react-grid-layout'
import { Card } from '../ui/card'

const ResponsiveGrid = WidthProvider(Responsive)

export default function ContainerGrid() {
  return (
    <ResponsiveGrid breakpoints={{ lg: window.innerWidth }} cols={{ lg: 12 }} rowHeight={30}>
      {['a','b','c'].map(i => <ItemCard key={i} data-grid={{ x: 0, y: 0, w: 1, h: 1}} />)}
    </ResponsiveGrid>
  )
}

function ItemCard({}) {
  return (
    <Card>Card Item Thing</Card>
  )
}
