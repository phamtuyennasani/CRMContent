import 'server-only'
import { availableModels, listPackages } from '@crm/core'
import { runtime } from './runtime'
import { requirePage } from './session'

export async function packageList() {
  const { env } = await requirePage('packages')
  const { db } = await runtime()
  const [items, models, images] = await Promise.all([listPackages(db, env.mode), availableModels(db, 'text'), availableModels(db, 'image')])
  const names = (list: typeof models) => list.map(({ code, name }) => ({ code, name }))
  return { items, options: { models: names(models), imageModels: names(images), creditPriced: models.some(model => model.creditPrice) } }
}

export type PackageOptions = Awaited<ReturnType<typeof packageList>>['options']
