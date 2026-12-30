import { useEffect, useMemo, useState, type JSX } from 'react';
import { useApp } from '../state/store';
import { Alert, Badge, Button, Field, ProgressBar, TextArea } from '../components/ui';
import { Icon } from '../components/Icon';
import { effectiveCps, estimateDurationMs, planKeystrokes, MAX_AUTOTYPE_LENGTH } from '../../shared/autotypePlan';
import { formatAccelerator } from '../../shared/settings';
import type { AutotypeEvent, AutotypePreferences, AutotypeStatus } from '../../shared/types';

const BLOCKED_SOFTWARE =
  'ProctorU (including Guardian Browser), Proctorio, Respondus LockDown Browser, Safe Exam Browser, Examplify, Honorlock, Examity, Pearson VUE/OnVUE, PSI Secure Browser, Mercer | Mettl, Talview, SimatsGuard, and anything whose window indicates a proctored exam.';

function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}m ${rest}s`;
}

export function AutotypeView(): JSX.Element {
  const { settings, info, updateSettings, toast } = useApp();
  const prefs = settings?.autotype ?? {
    cps: 12,
    jitterPct: 25,
    startDelayMs: 1500,
    linePauseMs: 120,
    typoRate: 0,
  };
  const [text, setText] = useState('');
  const [status, setStatus] = useState<AutotypeStatus | null>(null);
  const [armedText, setArmedText] = useState('');
  const [countdown, setCountdown] = useState<number | null>(null);
  const acknowledged = settings?.consent?.acknowledgedAutotype === true;
  const available = info?.autotype.available ?? false;
  const busy = status?.state === 'running' || status?.state === 'paused';
  const armed = status?.state === 'armed';

  useEffect(() => {
    void window.mukesh.autotype.status().then(setStatus);
    const off = window.mukesh.autotype.onEvent((event: AutotypeEvent) => {
      if (event.type === 'status' || event.type === 'done' || event.type === 'blocked') setStatus(event.status);
      if (event.type === 'countdown') setCountdown(event.seconds);
      if (event.type === 'error') toast.error(event.error.message);
      if (event.type === 'blocked') toast.error(event.reason);
      if (event.type === 'done') toast.success('Typing finished.');
    });
    return off;
  }, [toast]);

  useEffect(() => {
    if (status?.state === 'running') setCountdown(null);
  }, [status?.state]);

  const plan = useMemo(() => {
    if (!text.trim()) return null;
    const steps = planKeystrokes(text, { prefs });
    return {
      duration: estimateDurationMs(steps),
      cps: effectiveCps(steps),
      characters: [...text].filter((char) => char !== '\n').length,
    };
  }, [text, prefs]);

  function setPref<K extends keyof AutotypePreferences>(key: K, value: AutotypePreferences[K]): void {
    void updateSettings({ autotype: { ...prefs, [key]: value } });
  }

  async function arm(): Promise<void> {
    const result = await window.mukesh.autotype.arm(text);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setStatus(result.value);
    setArmedText(text);
    toast.info('Armed. Review the preview, then start typing.');
  }

  async function start(): Promise<void> {
    const result = await window.mukesh.autotype.start();
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setStatus(result.value);
  }

  async function pause(): Promise<void> {
    const result = await window.mukesh.autotype.pause();
    if (result.ok) setStatus(result.value);
  }

  async function resume(): Promise<void> {
    const result = await window.mukesh.autotype.resume();
    if (result.ok) setStatus(result.value);
  }

  async function stop(): Promise<void> {
    const result = await window.mukesh.autotype.stop();
    if (result.ok) setStatus(result.value);
  }

  const textChangedSinceArm = armed && text !== armedText;

  return (
    <div className="col" style={{ gap: 16, maxWidth: 980 }}>
      <Alert tone="warn" icon="shield">
        <strong>Autotype is for text you wrote, where automation is allowed.</strong>
        <span className="small">
          A run needs an explicit arm, a preview and a 3-second countdown. A visible indicator sits on top of your screen
          the whole time, Esc or the stop shortcut cancels instantly, and Mukesh refuses to type while assessment or
          proctoring software is in the foreground. Never use it in an exam, test or assessment.
        </span>
      </Alert>

      {!available ? (
        <Alert tone="danger" icon="warning">
          <strong>Autotype is unavailable on this system</strong>
          <span className="small">{info?.autotype.detail ?? 'The typing backend could not be initialised.'}</span>
        </Alert>
      ) : null}

      {!acknowledged ? (
        <Alert tone="danger" icon="warning">
          <span className="small">
            The autotype safety rules have not been accepted yet. Accept the terms on the welcome screen to unlock this
            feature.
          </span>
        </Alert>
      ) : null}

      {status?.state === 'blocked' ? (
        <Alert tone="danger" icon="shield">
          <strong>Typing was blocked</strong>
          <span className="small">{status.blockedReason ?? status.detail ?? 'The foreground application is not permitted.'}</span>
        </Alert>
      ) : null}

      <div className="card card--pad" style={{ display: 'grid', gap: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 className="card__title">Text to type</h3>
            <p className="card__hint">
              Click into the field you want filled after the countdown — Mukesh types into whatever window you focus.
            </p>
          </div>
          <Badge tone={status?.state === 'running' ? 'accent' : 'default'}>
            {status ? `${status.state} · ${status.backend}` : 'checking backend…'}
          </Badge>
        </div>

        <Field label="Draft" htmlFor="autotype-text" hint={`${text.length.toLocaleString()} / ${MAX_AUTOTYPE_LENGTH.toLocaleString()} characters`}>
          <TextArea
            id="autotype-text"
            style={{ minHeight: 180, fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
            placeholder="Paste or write the text you want inserted…"
            value={text}
            maxLength={MAX_AUTOTYPE_LENGTH}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
          />
        </Field>

        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <span className="small faint">
            {plan
              ? `≈ ${formatDuration(plan.duration)} at ${plan.cps} characters/sec (${plan.characters} characters)`
              : 'Nothing to type yet.'}
          </span>
          <div style={{ flex: 1 }} />
          {armed ? (
            <>
              <Button variant="ghost" onClick={() => void stop()}>
                Cancel preview
              </Button>
              <Button variant="primary" icon="play" disabled={!available || textChangedSinceArm} onClick={() => void start()}>
                Start typing (3s countdown)
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              icon="eye"
              disabled={!available || !acknowledged || busy || !text.trim()}
              onClick={() => void arm()}
            >
              Arm &amp; preview
            </Button>
          )}
        </div>

        {textChangedSinceArm ? (
          <Alert tone="warn" icon="warning">
            <span className="small">The draft changed after arming. Re-arm so you are previewing exactly what will be typed.</span>
          </Alert>
        ) : null}

        {armed ? (
          <div className="card card--pad" style={{ background: 'var(--surface-2)', display: 'grid', gap: 8 }}>
            <div className="row" style={{ gap: 8 }}>
              <Icon name="eye" size={15} />
              <strong style={{ fontSize: 12.5 }}>Preview — exactly what will be typed</strong>
            </div>
            <pre
              className="mono"
              style={{
                margin: 0,
                maxHeight: 160,
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                color: 'var(--text-muted)',
                fontSize: 12,
              }}
            >
              {armedText.slice(0, 900)}
              {armedText.length > 900 ? '\n…' : ''}
            </pre>
          </div>
        ) : null}
      </div>

      {busy || countdown !== null ? (
        <div className="card card--pad" style={{ display: 'grid', gap: 12 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="row" style={{ gap: 8 }}>
              <span className="status-dot status-dot--ok" />
              <strong style={{ fontSize: 13 }}>
                {countdown !== null ? `Starting in ${countdown}…` : status?.state === 'paused' ? 'Paused' : 'Typing in the focused window'}
              </strong>
            </div>
            <div className="row" style={{ gap: 8 }}>
              {status?.state === 'paused' ? (
                <Button size="sm" icon="play" onClick={() => void resume()}>
                  Resume
                </Button>
              ) : (
                <Button size="sm" icon="pause" onClick={() => void pause()} disabled={countdown !== null}>
                  Pause
                </Button>
              )}
              <Button size="sm" variant="danger" icon="stop" onClick={() => void stop()}>
                Stop (Esc)
              </Button>
            </div>
          </div>
          <ProgressBar
            value={status?.progress ?? 0}
            max={status?.total ?? 0}
            label={`${status?.progress ?? 0} of ${status?.total ?? 0} characters`}
          />
          <span className="small faint">
            The indicator window is visible in the corner of your screen. Esc and{' '}
            {formatAccelerator(settings?.hotkeys.autotypeStop ?? '', info?.platform ?? 'win32')} both stop immediately.
          </span>
        </div>
      ) : null}

      <div className="grid-2">
        <div className="card card--pad" style={{ display: 'grid', gap: 12 }}>
          <h3 className="card__title">Typing speed</h3>
          <Slider
            label="Characters per second"
            value={prefs.cps}
            min={1}
            max={40}
            step={1}
            suffix={`${prefs.cps}/s`}
            onChange={(value) => setPref('cps', value)}
          />
          <Slider
            label="Timing jitter"
            value={prefs.jitterPct}
            min={0}
            max={100}
            step={5}
            suffix={`±${prefs.jitterPct}%`}
            onChange={(value) => setPref('jitterPct', value)}
          />
          <Slider
            label="Delay before starting"
            value={prefs.startDelayMs}
            min={0}
            max={10000}
            step={250}
            suffix={`${(prefs.startDelayMs / 1000).toFixed(1)}s`}
            onChange={(value) => setPref('startDelayMs', value)}
          />
          <Slider
            label="Pause after each line"
            value={prefs.linePauseMs}
            min={0}
            max={2000}
            step={20}
            suffix={`${prefs.linePauseMs}ms`}
            onChange={(value) => setPref('linePauseMs', value)}
          />
          <Slider
            label="Simulated typos (corrected immediately)"
            value={prefs.typoRate}
            min={0}
            max={10}
            step={1}
            suffix={`${prefs.typoRate}%`}
            onChange={(value) => setPref('typoRate', value)}
          />
        </div>

        <div className="card card--pad" style={{ display: 'grid', gap: 10 }}>
          <h3 className="card__title">Safety guard</h3>
          <p className="small muted" style={{ margin: 0 }}>
            Before the first keystroke, and repeatedly during a run, Mukesh checks which application is in the foreground.
            If it matches assessment software, typing stops immediately.
          </p>
          <p className="small faint" style={{ margin: 0 }}>
            Blocked: {BLOCKED_SOFTWARE}
          </p>
          <div className="hairline" />
          <p className="small muted" style={{ margin: 0 }}>
            Mukesh itself is focused? Typing is refused, because typing into this window does nothing useful.
          </p>
          <p className="small faint" style={{ margin: 0 }}>
            The guard is best-effort: it can only see process names and window titles of local applications, so it cannot
            detect web-based proctoring inside your normal browser. You remain responsible for using autotype only where
            it is permitted.
          </p>
          <div className="hairline" />
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="kbd">{settings?.hotkeys.autotypePause}</span>
            <span className="small faint">pause/resume</span>
            <span className="kbd">{settings?.hotkeys.autotypeStop}</span>
            <span className="small faint">stop</span>
            <span className="kbd">Esc</span>
            <span className="small faint">stop while typing</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="field">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="field__label">{label}</span>
        <span className="small mono muted">{suffix}</span>
      </div>
      <input
        className="slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}
