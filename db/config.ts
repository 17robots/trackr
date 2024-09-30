import { defineDb, defineTable, column } from 'astro:db';

// https://astro.build/db/config

const User = defineTable({
  columns: {
    id: column.text({ primaryKey: true }),
  }
})

const Container = defineTable({
  columns: {
    creatorid: column.text({ references: () => User.columns.id }),
    name: column.text()
  },
  indexes: [
    { on: ["creatorid", "name"], unique: true },
  ]
})

const Item = defineTable({
  columns: {
    name: column.text(),
    type: column.text(),
    ordering: column.number(),
    width: column.number(),
  }
})

const ItemData = defineTable({
  columns: {
    id: column.text(),
    itemid: column.text(),
    model: column.text(),
    type: column.text(),
    key: column.text(),
    value: column.text(),
  }
})

const Model = defineTable({
  columns: {
    id: column.text(),
    name: column.text(),
    parent: column.text(),
  }
})

const ModelData = defineTable({
  columns: {
    id: column.text(),
    name: column.text(),
    type: column.text(),
    parent: column.text(),
  }
})

export default defineDb({ tables: { User, Container, Item, ItemData, Model, ModelData } });
