import type { ProviderCatalogueEntry, ProviderKind } from './types';

/**
 * Catalogue of supported providers.
 *
 * `supportsOAuth` is deliberately conservative: it is only true for providers
 * that publish an OAuth 2.0 authorization-code flow a third-party desktop app
 * can legitimately use. OpenAI, Anthropic, OpenRouter and DeepSeek issue API
 * keys only — there is no third-party OAuth flow to implement, so offering one
 * would be a fake integration.
 */
export const PROVIDER_CATALOGUE: ProviderCatalogueEntry[] = [
  {
    kind: 'openai',
    label: 'OpenAI',
    description: 'GPT models from the OpenAI platform. Billed by OpenAI to your account.',
    defaultBaseUrl: 'https://api.openai.com/v1',
    requiresBaseUrl: false,
    apiKeyLabel: 'OpenAI API key',
    apiKeyPlaceholder: 'sk-…',
    apiKeyDocsUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-4o',
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'o4-mini'],
    supportsOAuth: false,
    oauthNote:
      'OpenAI does not publish a third-party OAuth flow for platform API access. Use an API key with a scoped project key.',
  },
  {
    kind: 'anthropic',
    label: 'Anthropic Claude',
    description: 'Claude models over the Anthropic Messages API.',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    requiresBaseUrl: false,
    apiKeyLabel: 'Anthropic API key',
    apiKeyPlaceholder: 'sk-ant-…',
    apiKeyDocsUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-sonnet-4-5',
    models: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5', 'claude-3-7-sonnet-latest'],
    supportsOAuth: false,
    oauthNote:
      'Anthropic issues API keys only; it does not provide a third-party OAuth flow for the Messages API.',
  },
  {
    kind: 'google',
    label: 'Google Gemini',
    description: 'Gemini models through the Google AI (Generative Language) API.',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresBaseUrl: false,
    apiKeyLabel: 'Google AI Studio API key',
    apiKeyPlaceholder: 'AIza…',
    apiKeyDocsUrl: 'https://aistudio.google.com/app/apikey',
    defaultModel: 'gemini-2.5-pro',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
    supportsOAuth: true,
    oauthNote:
      'Gemini accepts OAuth 2.0 access tokens with the cloud-platform scope. This needs your own Google Cloud OAuth client (Desktop app type) with the Generative Language API enabled.',
    defaultOAuth: {
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    },
  },
  {
    kind: 'openrouter',
    label: 'OpenRouter',
    description: 'One key for many upstream models, routed by OpenRouter.',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    requiresBaseUrl: false,
    apiKeyLabel: 'OpenRouter API key',
    apiKeyPlaceholder: 'sk-or-v1-…',
    apiKeyDocsUrl: 'https://openrouter.ai/keys',
    defaultModel: 'openrouter/auto',
    models: ['openrouter/auto', 'openai/gpt-4o', 'anthropic/claude-sonnet-4.5', 'google/gemini-2.5-pro'],
    supportsOAuth: false,
    oauthNote: 'OpenRouter authenticates with API keys only.',
  },
  {
    kind: 'deepseek',
    label: 'DeepSeek',
    description: 'DeepSeek chat and reasoning models, OpenAI-compatible API.',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    requiresBaseUrl: false,
    apiKeyLabel: 'DeepSeek API key',
    apiKeyPlaceholder: 'sk-…',
    apiKeyDocsUrl: 'https://platform.deepseek.com/api_keys',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    supportsOAuth: false,
    oauthNote: 'DeepSeek authenticates with API keys only.',
  },
  {
    kind: 'custom',
    label: 'OpenAI-compatible endpoint',
    description:
      'Any OpenAI-compatible gateway (Azure OpenAI, LiteLLM, vLLM, Ollama, LM Studio, your own proxy).',
    defaultBaseUrl: null,
    requiresBaseUrl: true,
    apiKeyLabel: 'API key or bearer token',
    apiKeyPlaceholder: 'optional for local endpoints',
    apiKeyDocsUrl: '',
    defaultModel: 'gpt-4o-mini',
    models: [],
    supportsOAuth: true,
    oauthNote:
      'Enterprise gateways (Azure AD, Keycloak, Okta, your own IdP) can be connected with your own OAuth 2.0 authorisation-code + PKCE client.',
    defaultOAuth: {
      authorizeUrl: '',
      tokenUrl: '',
      scopes: ['openid', 'profile', 'email'],
    },
  },
];

export function catalogueFor(kind: ProviderKind): ProviderCatalogueEntry {
  const entry = PROVIDER_CATALOGUE.find((item) => item.kind === kind);
  if (!entry) throw new Error(`Unknown provider kind: ${kind}`);
  return entry;
}

/** Human labels for modes, used in menus, logs and the tray. */
export const MODE_LABELS = {
  chat: 'Chat',
  duel: 'Duel',
  interview: 'Interview',
  autotype: 'Autotype',
} as const;
