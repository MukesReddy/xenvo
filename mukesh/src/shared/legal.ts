/**
 * Versioned legal copy. The versions below are stored with the user's consent
 * record; bumping either version forces a re-consent on next launch.
 */

export const TERMS_VERSION = '2026-01-1';
export const PRIVACY_VERSION = '2026-01-1';

export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

export const TERMS_SECTIONS: LegalSection[] = [
  {
    heading: '1. What Mukesh is',
    paragraphs: [
      'Mukesh is a desktop client for large language models that you connect yourself. It does not include, resell or proxy any AI service. Every request is sent directly from your computer to the provider you configured, using credentials you supplied.',
      'There is no Mukesh account, no Mukesh server and no telemetry service. The application runs entirely on your device.',
    ],
  },
  {
    heading: '2. Your provider accounts',
    paragraphs: [
      'You are responsible for every AI provider account you connect, for keeping its credentials secure, and for complying with that provider’s terms of service, usage policies and rate limits.',
      'Some providers charge for usage. All billing, quotas and overage charges incurred through the credentials you connect are your responsibility. Mukesh cannot see, cap or bill your usage.',
    ],
  },
  {
    heading: '3. Data you send to providers',
    paragraphs: [
      'Anything you submit in Chat, Duel or Interview is transmitted to the provider(s) you selected for that request, together with the conversation context needed to answer it. Those providers process the data under their own terms and privacy policies.',
      'Do not submit material you are not allowed to share with a third-party AI provider: trade secrets, patient or student records, secrets and credentials, or content covered by a confidentiality agreement.',
    ],
  },
  {
    heading: '4. Acceptable use',
    paragraphs: [
      'You must not use Mukesh to cheat on an examination, assessment, certification or proctored test, or to misrepresent AI-generated work as your own where that is prohibited by the organisation assessing you.',
      'You must not use Mukesh to evade, disable or interfere with monitoring, proctoring, integrity-checking or security software, or to access systems you are not authorised to use.',
      'You must not use Mukesh to generate unlawful content, to harass, or in breach of a provider’s acceptable-use policy.',
      'Autotype is provided only for text insertion where automated assistance is permitted — for example dictating your own drafted text into your own editor. See section 5.',
    ],
  },
  {
    heading: '5. Autotype safety rules',
    paragraphs: [
      'Autotype is user-initiated: text is inserted only after you arm a run, preview the text, and confirm. A visible indicator window stays on screen for the whole run, and pressing Esc or the stop shortcut cancels immediately.',
      'Mukesh refuses to type while it detects a known assessment or proctoring application in the foreground, and will not hide itself, capture other applications, or automate activity in windows you did not deliberately target.',
      'You are responsible for confirming that automated text insertion is allowed in the application you are typing into. If it is not allowed, do not use the feature.',
    ],
  },
  {
    heading: '6. No warranty and limitation of liability',
    paragraphs: [
      'Mukesh is provided “as is”, without warranty of any kind. Model output can be wrong, incomplete or biased; you must verify anything you rely on.',
      'To the maximum extent permitted by law, the authors are not liable for indirect or consequential loss, lost profits, provider charges, or any consequence of content you submitted or inserted.',
    ],
  },
  {
    heading: '7. Changes',
    paragraphs: [
      'These terms are versioned. When they change, Mukesh asks for your acceptance again before any AI feature becomes usable. The version you accepted is stored locally with a timestamp.',
      'You may stop using the application at any time, disconnect providers and delete all locally stored data from Settings → Data.',
    ],
  },
];

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    heading: '1. Short version',
    paragraphs: [
      'Mukesh has no backend. It does not collect analytics, crash reports, advertising identifiers or usage statistics, and it never sends your data anywhere except the AI providers you configure.',
    ],
  },
  {
    heading: '2. What is stored on your device',
    paragraphs: [
      'Settings: theme, hotkeys, mode preferences, provider configuration (labels, base URLs, model names, temperatures), and the versions of the terms you accepted.',
      'Credentials: API keys, OAuth client secrets, access tokens and refresh tokens. These are encrypted with your operating system’s protected storage (DPAPI on Windows, Keychain on macOS, libsecret on Linux) where available, and otherwise with AES-256-GCM using a locally generated key file readable only by your user account.',
      'Conversations, duel sessions and interview sessions: stored as JSON under the application data folder so you can reopen them. Nothing is uploaded.',
      'Logs: rotating local log files that record lifecycle events and error codes. Credentials, request bodies and model output are never written to logs.',
    ],
  },
  {
    heading: '3. What is transmitted, and to whom',
    paragraphs: [
      'When you send a prompt, the prompt, your configured system prompt, the recent conversation context, the model name and your sampling settings go to the provider you selected — and to no one else. With OAuth, the provider also receives your access token.',
      'Provider names and endpoints: OpenAI (api.openai.com), Anthropic (api.anthropic.com), Google (generativelanguage.googleapis.com), OpenRouter (openrouter.ai), DeepSeek (api.deepseek.com), or any OpenAI-compatible base URL you configure.',
      'OAuth authorisation happens in your system browser at the provider’s own domain. Mukesh receives only the authorisation code on a loopback address (127.0.0.1) and exchanges it for tokens directly with the provider.',
    ],
  },
  {
    heading: '4. Your controls',
    paragraphs: [
      'You can remove a provider, which deletes its stored credentials. Settings → Data can wipe credentials, conversations, sessions and logs independently, and “Delete everything” removes the application data folder.',
      'Uninstalling the application does not remove the per-user data folder; delete it from Settings → Data first if you want a complete removal.',
    ],
  },
  {
    heading: '5. Children',
    paragraphs: ['Mukesh is not directed at children and is not intended for use by anyone under 16.'],
  },
  {
    heading: '6. Contact and changes',
    paragraphs: [
      'This policy is versioned alongside the terms. Material changes are presented for re-acceptance on next launch.',
      'This application is distributed without a hosted service, so there is no data controller holding your information other than you and the providers you choose.',
    ],
  },
];
