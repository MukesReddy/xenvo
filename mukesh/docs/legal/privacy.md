# Mukesh privacy policy

Version: **2026-01-1**

This document is generated from `src/shared/legal.ts`, the same text the application displays and the
version stored with your consent record. Changing the version forces every user to accept the new text.

## 1. Short version

Mukesh has no backend. It does not collect analytics, crash reports, advertising identifiers or usage statistics, and it never sends your data anywhere except the AI providers you configure.

## 2. What is stored on your device

Settings: theme, hotkeys, mode preferences, provider configuration (labels, base URLs, model names, temperatures), and the versions of the terms you accepted.

Credentials: API keys, OAuth client secrets, access tokens and refresh tokens. These are encrypted with your operating system’s protected storage (DPAPI on Windows, Keychain on macOS, libsecret on Linux) where available, and otherwise with AES-256-GCM using a locally generated key file readable only by your user account.

Conversations, duel sessions and interview sessions: stored as JSON under the application data folder so you can reopen them. Nothing is uploaded.

Logs: rotating local log files that record lifecycle events and error codes. Credentials, request bodies and model output are never written to logs.

## 3. What is transmitted, and to whom

When you send a prompt, the prompt, your configured system prompt, the recent conversation context, the model name and your sampling settings go to the provider you selected — and to no one else. With OAuth, the provider also receives your access token.

Provider names and endpoints: OpenAI (api.openai.com), Anthropic (api.anthropic.com), Google (generativelanguage.googleapis.com), OpenRouter (openrouter.ai), DeepSeek (api.deepseek.com), or any OpenAI-compatible base URL you configure.

OAuth authorisation happens in your system browser at the provider’s own domain. Mukesh receives only the authorisation code on a loopback address (127.0.0.1) and exchanges it for tokens directly with the provider.

## 4. Your controls

You can remove a provider, which deletes its stored credentials. Settings → Data can wipe credentials, conversations, sessions and logs independently, and “Delete everything” removes the application data folder.

Uninstalling the application does not remove the per-user data folder; delete it from Settings → Data first if you want a complete removal.

## 5. Children

Mukesh is not directed at children and is not intended for use by anyone under 16.

## 6. Contact and changes

This policy is versioned alongside the terms. Material changes are presented for re-acceptance on next launch.

This application is distributed without a hosted service, so there is no data controller holding your information other than you and the providers you choose.
