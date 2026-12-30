import { useMemo, useState, type JSX } from 'react';
import { useApp } from '../state/store';
import { Alert, Button, CheckLine } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { PRIVACY_SECTIONS, PRIVACY_VERSION, TERMS_SECTIONS, TERMS_VERSION } from '../../shared/legal';

type Step = 0 | 1 | 2 | 3 | 4;

/**
 * First-run gate: the application is unusable until the terms, the privacy
 * policy and the autotype safety rules are explicitly accepted. Consent is
 * versioned, so a change to either document re-triggers this flow.
 */
export function Onboarding(): JSX.Element {
  const { settings, refresh, toast, setView } = useApp();
  const [step, setStep] = useState<Step>(0);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [autotypeAccepted, setAutotypeAccepted] = useState(false);
  const [saving, setSaving] = useState(false);

  const canFinish = termsAccepted && privacyAccepted && autotypeAccepted;
  const stale = useMemo(() => Boolean(settings?.consent), [settings?.consent]);

  async function finish(goToProviders: boolean): Promise<void> {
    if (!canFinish) return;
    setSaving(true);
    try {
      const result = await window.mukesh.settings.acceptConsent({
        termsVersion: TERMS_VERSION,
        privacyVersion: PRIVACY_VERSION,
        acceptedAt: Date.now(),
        acknowledgedAutotype: true,
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      await refresh();
      if (goToProviders) setView('providers');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="onboarding">
      <div className="onboarding__card">
        <div className="row" style={{ gap: 14 }}>
          <div className="rail__brand" style={{ marginBottom: 0, width: 46, height: 46, fontSize: 20 }}>
            M
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 20, letterSpacing: '-0.02em' }}>
              {stale ? 'Updated terms need your acceptance' : 'Welcome to Mukesh'}
            </h2>
            <p className="muted small" style={{ margin: '2px 0 0' }}>
              {stale
                ? 'The terms or privacy policy changed since you last accepted them.'
                : 'A desktop assistant that connects to the AI providers you choose.'}
            </p>
          </div>
        </div>

        <div className="onboarding__steps" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((index) => (
            <span key={index} className={`onboarding__step ${index <= step ? 'onboarding__step--active' : ''}`} />
          ))}
        </div>

        {step === 0 ? (
          <div className="col">
            <Alert tone="accent" icon="shield">
              <strong>No Mukesh account, no Mukesh server.</strong>
              <span>
                Everything runs on this computer. Requests go straight from your machine to the provider you connect,
                using credentials encrypted with your operating system&apos;s protected storage.
              </span>
            </Alert>
            <div className="grid-2">
              <Feature icon="chat" title="Chat" body="Streaming conversations with any connected model, saved locally." />
              <Feature icon="duel" title="Duel" body="Two models answer the same question; compare or have a third judge." />
              <Feature icon="interview" title="Interview" body="Mock interviews with rubric-based scoring and a debrief." />
              <Feature icon="keyboard" title="Autotype" body="Visible, cancellable text insertion — never in assessment software." />
            </div>
            <Alert tone="warn" icon="warning">
              <span>
                Before you can use any AI feature you must accept the terms and privacy policy (version{' '}
                <span className="mono">{TERMS_VERSION}</span>) and acknowledge the autotype safety rules.
              </span>
            </Alert>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="col">
            <h3 style={{ margin: 0, fontSize: 15 }}>Terms and conditions</h3>
            <div className="legal" tabIndex={0} aria-label="Terms and conditions">
              {TERMS_SECTIONS.map((section) => (
                <section key={section.heading}>
                  <h3>{section.heading}</h3>
                  {section.paragraphs.map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
                </section>
              ))}
            </div>
            <CheckLine
              checked={termsAccepted}
              onChange={setTermsAccepted}
              label="I have read and accept the terms and conditions."
              id="accept-terms"
            />
          </div>
        ) : null}

        {step === 2 ? (
          <div className="col">
            <h3 style={{ margin: 0, fontSize: 15 }}>Privacy policy</h3>
            <div className="legal" tabIndex={0} aria-label="Privacy policy">
              {PRIVACY_SECTIONS.map((section) => (
                <section key={section.heading}>
                  <h3>{section.heading}</h3>
                  {section.paragraphs.map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
                </section>
              ))}
            </div>
            <CheckLine
              checked={privacyAccepted}
              onChange={setPrivacyAccepted}
              label="I understand what is stored locally and what is sent to providers."
              id="accept-privacy"
            />
          </div>
        ) : null}

        {step === 3 ? (
          <div className="col">
            <h3 style={{ margin: 0, fontSize: 15 }}>Autotype safety rules</h3>
            <Alert tone="warn" icon="shield">
              <span>
                Autotype inserts text you have written into whichever application you focus, at a pace you set. It is
                only for use where automated assistance is permitted.
              </span>
            </Alert>
            <div className="card card--pad" style={{ display: 'grid', gap: 8 }}>
              <Rule text="A run always starts with an explicit arm, a preview, and a 3-second countdown." />
              <Rule text="A visible indicator stays on screen while typing; Esc or Ctrl+Alt+X stops immediately." />
              <Rule text="Mukesh refuses to type while known proctoring, lockdown-browser or assessment software is in the foreground." />
              <Rule text="Mukesh never hides itself, never captures other applications, and never types without your trigger." />
              <Rule text="Using autotype during a test, exam or assessment is prohibited and breaches these terms." />
            </div>
            <CheckLine
              checked={autotypeAccepted}
              onChange={setAutotypeAccepted}
              label="I will not use autotype in exams, assessments or any context where automated assistance is prohibited."
              id="accept-autotype"
            />
          </div>
        ) : null}

        {step === 4 ? (
          <div className="col">
            <h3 style={{ margin: 0, fontSize: 15 }}>Connect a provider</h3>
            <p className="muted small" style={{ margin: 0 }}>
              Mukesh needs at least one AI provider. You can add several and switch between them at any time.
            </p>
            <div className="grid-2">
              <div className="card card--pad" style={{ display: 'grid', gap: 6 }}>
                <strong style={{ fontSize: 13 }}>API key (recommended)</strong>
                <span className="small muted">
                  OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek and any OpenAI-compatible endpoint. Keys are stored
                  encrypted and never leave this machine.
                </span>
              </div>
              <div className="card card--pad" style={{ display: 'grid', gap: 6 }}>
                <strong style={{ fontSize: 13 }}>OAuth (where the provider supports it)</strong>
                <span className="small muted">
                  Gemini accepts OAuth tokens; enterprise gateways can use your own IdP. You supply the OAuth client —
                  nothing is bundled or invented.
                </span>
              </div>
            </div>
            <Alert tone="default" icon="lock">
              <span>
                Mukesh will not ask for a password for any AI service, and no credential is ever written to a log or a
                file inside the project.
              </span>
            </Alert>
          </div>
        ) : null}

        <div className="row" style={{ justifyContent: 'space-between' }}>
          <Button variant="ghost" onClick={() => setStep((current) => (current > 0 ? ((current - 1) as Step) : current))} disabled={step === 0 || saving}>
            Back
          </Button>
          <div className="row" style={{ gap: 8 }}>
            {step < 4 ? (
              <Button
                variant="primary"
                onClick={() => setStep((current) => ((current + 1) as Step))}
                disabled={
                  (step === 1 && !termsAccepted) || (step === 2 && !privacyAccepted) || (step === 3 && !autotypeAccepted)
                }
              >
                Continue
              </Button>
            ) : (
              <>
                <Button onClick={() => void finish(false)} disabled={!canFinish || saving} loading={saving}>
                  Finish
                </Button>
                <Button variant="primary" onClick={() => void finish(true)} disabled={!canFinish || saving} loading={saving}>
                  Finish and add a provider
                </Button>
              </>
            )}
          </div>
        </div>

        {!canFinish && step === 4 ? (
          <Alert tone="warn" icon="warning">
            <span>Go back and accept all three items before finishing.</span>
          </Alert>
        ) : null}
      </div>
    </div>
  );
}

function Feature({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  return (
    <div className="card card--pad" style={{ display: 'grid', gap: 6 }}>
      <div className="row" style={{ gap: 8 }}>
        <IconBadge name={icon} />
        <strong style={{ fontSize: 13 }}>{title}</strong>
      </div>
      <span className="small muted">{body}</span>
    </div>
  );
}

function IconBadge({ name }: { name: IconName }) {
  return (
    <span
      style={{
        width: 26,
        height: 26,
        borderRadius: 8,
        display: 'grid',
        placeItems: 'center',
        background: 'var(--accent-soft)',
        color: 'var(--accent)',
      }}
    >
      <Icon name={name} size={15} />
    </span>
  );
}

function Rule({ text }: { text: string }) {
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 8 }}>
      <span style={{ color: 'var(--accent)', marginTop: 2 }}>
        <Icon name="check" size={14} />
      </span>
      <span className="small muted">{text}</span>
    </div>
  );
}
