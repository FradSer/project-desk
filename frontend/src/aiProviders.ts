import {ANTHROPIC_MODELS as claude} from '@earendil-works/pi-ai/providers/anthropic.models'
import {OPENAI_MODELS as gpt} from '@earendil-works/pi-ai/providers/openai.models'

export const providers = {
  openai: {
    name: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    path: '/responses',
    models: [
      gpt['gpt-6.2-sol'],
      gpt['gpt-6.3-astra'],
      gpt['gpt-6.1-terra'],
      gpt['gpt-6-luna'],
      gpt['gpt-5.4-mini'],
    ],
  },
  anthropic: {
    name: 'Anthropic',
    baseURL: 'https://api.anthropic.com',
    path: '/v1/messages',
    models: [
      claude['claude-sonnet-5-6'],
      claude['claude-opus-5-6'],
      claude['claude-haiku-5-5'],
      claude['claude-fable-5-2'],
    ],
  },
  custom: {name: 'Custom', baseURL: '', path: '/chat/completions', models: []},
} as const

export type AIProvider = keyof typeof providers

export function listedModel({provider = 'custom', model}: {provider?: AIProvider; model: string}) {
  return providers[provider].models.find((entry) => entry.id === model)
}

export function preset(provider: AIProvider) {
  const {models, baseURL} = providers[provider]
  return {provider, baseURL, model: models[0]?.id ?? ''}
}
