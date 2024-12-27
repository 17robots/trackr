'use client'
import { Responsive, WidthProvider } from 'react-grid-layout'
import { Card } from '../ui/card'

const ResponsiveGrid = WidthProvider(Responsive)

export default function ContainerGrid() {
  return (
    <ResponsiveGrid breakpoints={{lg: window.innerWidth}} cols={{ lg: 12}} rowHeight={30}>
      <Card key='a' data-grid={{ x: 0, y: 0, w: 1, h: 2 }}>a</Card>
      <Card key='b' data-grid={{ x: 0, y: 0, w: 1, h: 2 }}>b</Card>
      <Card key='c' data-grid={{ x: 0, y: 0, w: 1, h: 2 }}>c</Card>
    </ResponsiveGrid>
  )
}
