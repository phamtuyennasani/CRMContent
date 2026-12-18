'use server'

import { revalidatePath } from 'next/cache'
import {
  addModels, connectProvider, deleteModel, deleteProvider, refreshModels, routes, setDefaultModel,
  testModel, updateModel, updateProvider, UserError, type AiContext, type ListedModel, type ModelTestResult, type Purpose,
} from '@crm/core'
import { aiContext } from '@/server/ai'
import { requirePage } from '@/server/session'
import { actionError } from '@/server/providers'
import type { Result } from '@/components/providers/use-operation'

async function mutate<T>(work: (ctx: AiContext) => Promise<T>): Promise<Result<T>> {
  await requirePage('providers')
  const ctx = await aiContext()
  try {
    return { value: await work(ctx) }
  } catch (error) {
    return { error: actionError(error) }
  } finally {
    // Core cũng lưu thời điểm và mã lỗi khi kiểm tra không thành công.
    revalidatePath(routes.providers)
  }
}

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

export async function connect(purpose: Purpose, form: FormData) {
  return mutate(ctx => connectProvider(ctx, {
    purpose, name: field(form, 'name'), baseUrl: field(form, 'baseUrl'), apiKey: field(form, 'apiKey'),
  }))
}

export async function loadModels(code: string): Promise<Result<ListedModel[]>> {
  return mutate(ctx => refreshModels(ctx, code))
}

export async function saveModels(code: string, purpose: Purpose, ids: string[], imageSize: string) {
  return mutate(async ctx => {
    if (purpose !== 'text' && purpose !== 'image') throw new UserError('invalid_input', 'Chọn nhóm model.')
    return addModels(ctx, code, purpose, ids, { imageSize })
  })
}

export async function checkModel(code: string, confirmCharge: boolean): Promise<Result<ModelTestResult>> {
  return mutate(ctx => testModel(ctx, code, { confirmCharge: confirmCharge === true }))
}

export type Edit = 'provider' | 'limits' | 'model' | 'deleteModel' | 'deleteProvider'

export async function edit(kind: Edit, code: string, form: FormData) {
  return mutate(async ctx => {
    const name = field(form, 'name')
    switch (kind) {
      case 'provider': return updateProvider(ctx, code, { name, baseUrl: field(form, 'baseUrl'), apiKey: field(form, 'apiKey') })
      case 'limits': return updateProvider(ctx, code, { limits: {
        maxConcurrency: Number(field(form, 'maxConcurrency')),
        requestsPerMinute: Number(field(form, 'requestsPerMinute')),
        tokensPerMinute: Number(field(form, 'tokensPerMinute')),
      } })
      case 'model': return updateModel(ctx.db, code, {
        name, ...(form.has('imageSize') ? { imageSize: field(form, 'imageSize') } : {}),
        // Để trống là dùng mặc định của hệ thống.
        ...(form.has('outlineTokens') ? { outlineTokens: field(form, 'outlineTokens') ? Number(field(form, 'outlineTokens')) : null } : {}),
      })
      case 'deleteModel': return deleteModel(ctx.db, code)
      case 'deleteProvider': return deleteProvider(ctx.db, code)
      default: throw new UserError('invalid_input', 'Thao tác không hợp lệ.')
    }
  })
}

export async function setEnabled(kind: 'provider' | 'model', code: string, enabled: boolean) {
  return mutate(async ctx => {
    if (typeof enabled !== 'boolean') throw new UserError('invalid_input', 'Trạng thái không hợp lệ.')
    if (kind === 'provider') return updateProvider(ctx, code, { enabled })
    if (kind === 'model') return updateModel(ctx.db, code, { enabled })
    throw new UserError('invalid_input', 'Thao tác không hợp lệ.')
  })
}

export async function makeDefault(code: string) {
  return mutate(ctx => setDefaultModel(ctx.db, code))
}
