# Provider integration

Mukesh talks to three wire formats:

| Adapter | Used by | Auth header |
| --- | --- | --- |
| OpenAI Chat Completions | OpenAI, DeepSeek, OpenRouter, custom OpenAI-compatible | `Authorization: Bearer <key>` |
| Anthropic Messages | Anthropic Claude | `x-api-key` + `anthropic-version: 2023-06-01` |
| Gemini Generative Language | Google Gemini | `x-goog-api-key` (API key) or `Authorization: Bearer` (OAuth) |

Everything provider-specific lives in `src/main/llm/adapters.ts`, so adding a provider that speaks one of these
formats needs no new code — only a catalogue entry in `src/shared/providers.ts` and a key.

## OpenAI

- Base URL `https://api.openai.com/v1`, endpoint `POST /chat/completions`, `GET /models`.
- API key from <https://platform.openai.com/api-keys>. Keys start with `sk-`.
- Reasoning models (`o1`, `o3`, `o4`, `gpt-5…`) are detected by name: the request switches to
  `max_completion_tokens` and omits `temperature`, because those models reject sampling parameters.
- `stream_options.include_usage` is set so token counts come back at the end of the stream.
- **OAuth:** not offered. OpenAI does not expose a third-party OAuth flow for API access; the agent-facing
  ChatGPT flow in the reference material is not a public API authorisation mechanism and Mukesh does not
  imitate it.

Default models offered in the picker: `gpt-4o`, `gpt-4o-mini`, `gpt-4.1`, `gpt-4.1-mini`, `o4-mini`, `gpt-5`,
`gpt-5-mini`. Use **Load models** to replace this list with the live one.

## Anthropic

- Base URL `https://api.anthropic.com/v1`, endpoint `POST /messages`, `GET /models`.
- API key from <https://console.anthropic.com/settings/keys>. Keys start with `sk-ant-`.
- System prompts use the native `system` field and are kept out of `messages` (Anthropic rejects a `system` role).
- Streaming uses `content_block_delta` events; token usage arrives in `message_start` and `message_delta`.
- **OAuth:** not offered for the public API. Anthropic's console login is not a third-party API authorisation
  flow.

Default models: `claude-sonnet-4-5`, `claude-opus-4-1`, `claude-haiku-4-5`, `claude-3-5-haiku-latest`.

## Google Gemini

- Base URL `https://generativelanguage.googleapis.com/v1beta`; endpoint
  `POST /models/{model}:streamGenerateContent?alt=sse`, `GET /models`.
- Roles are mapped `assistant → model`, `user → user`; the system prompt becomes `systemInstruction`.
- Model ids are passed without the `models/` prefix.
- **API key:** from <https://aistudio.google.com/apikey> (starts with `AIza`).
- **OAuth (supported):** Mukesh implements the standard Google authorisation-code flow with PKCE:
  1. Create an OAuth client of type **Desktop app** in a Google Cloud project.
  2. Enable the *Generative Language API* for that project.
  3. In Mukesh: Providers → Add provider → Google Gemini → *OAuth* → paste the client ID (and secret if your
     client type requires one) → **Connect account**.
  4. Register `http://127.0.0.1:<port>/oauth/callback` if your client requires an explicit redirect allowlist;
     Google's *Desktop app* clients accept any loopback port, and Mukesh logs the exact URI it used.
  Scopes requested: `openid`, `email`, `profile`, `https://www.googleapis.com/auth/generative-language`.
  Tokens are refreshed automatically 60 seconds before expiry; **Disconnect** deletes them.

## OpenRouter

- Base URL `https://openrouter.ai/api/v1`. Keys start with `sk-or-v1-`.
- Mukesh sends `HTTP-Referer` and `X-Title: Mukesh` headers as OpenRouter's guidelines request.
- Model ids are namespaced (`anthropic/claude-sonnet-4.5`, `google/gemini-2.5-pro`, …). The picker defaults to
  a few popular ones; **Load models** returns the full catalogue.
- **OAuth:** not offered. OpenRouter authenticates API traffic with keys (its OAuth is for its own web login).

## DeepSeek

- Base URL `https://api.deepseek.com/v1`, models `deepseek-chat` and `deepseek-reasoner`.
- Keys from <https://platform.deepseek.com/api_keys>.
- **OAuth:** not offered.

## Custom OpenAI-compatible endpoints

Any service that implements `POST /chat/completions` and (optionally) `GET /models` works:

- **Base URL must be `https://…`.** Plain `http://` is accepted only for `localhost`, `127.0.0.1` and `[::1]`
  (for local runtimes such as Ollama or LM Studio).
- API key is optional for custom providers — local servers usually accept any value, and the field can be left
  empty.
- **OAuth (supported):** fill in the authorisation URL, token URL, scopes and client ID of your identity provider
  and press **Connect account**. Mukesh performs the code+PKCE flow against a loopback redirect and uses the
  resulting access token as a bearer token, refreshing it before expiry. This is the documented gateway pattern
  for enterprise deployments; it is only shown for custom providers, where the client details are yours.

## Connection testing and model discovery

**Test connection** is a real request, not a simulation:

1. `GET /models` (or `/models?key=…` for Gemini) using the stored credential.
2. If that endpoint answers 404/405 (common on gateways), Mukesh falls back to a 16-token completion against the
   configured model.
3. Success stores the returned model list, marks the provider **Connected**, and shows how many models were found.
   Failure stores the normalised error and shows the provider's own message.

## Error handling

| Situation | Code | What the UI shows |
| --- | --- | --- |
| 401/403 | `auth` | The provider's message, and “check the key in Providers”. |
| 402, or a 4xx mentioning quota/billing | `quota` | Billing/quota guidance. |
| 429 | `rate_limit` | Retryable; the card offers **Retry**. |
| 5xx | `server` | Retryable; suggests trying again later. |
| Request aborted by user | `aborted` | Message marked “stopped”, partial text kept. |
| 120 s with no completion | `timeout` | Retry offered. |
| `fetch` TypeError | `network` | Suggests checking the connection/proxy. |
| Unparseable stream | `parse` | Suggests switching models or retrying. |
| Misconfiguration | `not_configured` | Points at the missing field. |

Provider responses are truncated to 400 characters before display, and every error carries the provider id so
multi-provider screens can attribute it.
