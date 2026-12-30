import { useMemo, useState, type JSX } from 'react';
import { useApp } from '../state/store';
import { Markdown } from '../components/Markdown';
import { Alert, Badge, Button, EmptyState, Field, Segmented, TextArea, TextInput } from '../components/ui';
import { Icon } from '../components/Icon';
import type { DuelEvaluation, DuelSessionResult, DuelTurn, PublicProvider } from '../../shared/types';

export function DuelView(): JSX.Element {
  const { providers, settings, updateSettings, toast, setView } = useApp();
  const [leftId, setLeftId] = useState(providers[0]?.id ?? '');
  const [rightId, setRightId] = useState(providers[1]?.id ?? providers[0]?.id ?? '');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnIndex, setTurnIndex] = useState(0);
  const [session, setSession] = useState<DuelSessionResult | null>(null);

  const rounds = settings?.duel.rounds ?? 1;
  const judgeId = settings?.duel.judgeProviderId ?? '';
  const left = providers.find((entry) => entry.id === leftId) ?? providers[0];
  const right = providers.find((entry) => entry.id === rightId) ?? providers[1] ?? providers[0];
  const judged = Boolean(session?.evaluation);

  const canRun = Boolean(question.trim()) && Boolean(left) && Boolean(right) && !busy;
  const activeTurn: DuelTurn | null = session?.turns[turnIndex] ?? null;

  const judgeCandidates = useMemo<PublicProvider[]>(() => providers, [providers]);

  async function run(followUp: boolean): Promise<void> {
    if (!left || !right) return;
    setBusy(true);
    setError(null);
    try {
      const result = await window.mukesh.duel.run({
        leftProviderId: left.id,
        rightProviderId: right.id,
        question: question.trim(),
        rounds,
        judgeProviderId: judgeId || null,
        history: followUp ? (session?.turns ?? []) : [],
      });
      if (!result.ok) {
        setError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      const next = followUp && session
        ? { ...result.value, turns: [...session.turns, ...result.value.turns] }
        : result.value;
      setSession(next);
      setTurnIndex(next.turns.length - 1);
      if (!followUp) setQuestion('');
      const failed = next.turns.flatMap((turn) => turn.answers.filter((answer) => answer.error));
      if (failed.length > 0) {
        toast.error(`${failed.length} answer(s) failed — see the error card for the provider message.`);
      }
    } finally {
      setBusy(false);
    }
  }

  if (providers.length < 2) {
    return (
      <EmptyState
        icon="duel"
        title="Duel needs two providers"
        body="Connect a second provider (or two different models) to compare answers side by side."
        actions={
          <Button variant="primary" icon="plug" onClick={() => setView('providers')}>
            Open providers
          </Button>
        }
      />
    );
  }

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="card card--pad" style={{ display: 'grid', gap: 14 }}>
        <div className="grid-3">
          <Field label="Left model" htmlFor="duel-left">
            <select
              id="duel-left"
              className="select"
              value={left?.id ?? ''}
              onChange={(event) => setLeftId(event.target.value)}
            >
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label} · {provider.model}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Right model" htmlFor="duel-right">
            <select
              id="duel-right"
              className="select"
              value={right?.id ?? ''}
              onChange={(event) => setRightId(event.target.value)}
            >
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label} · {provider.model}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Judge (optional)"
            hint="A third model rates the final round. Leave as “None” to compare yourself."
            htmlFor="duel-judge"
          >
            <select
              id="duel-judge"
              className="select"
              value={judgeId}
              onChange={(event) =>
                void updateSettings({
                  duel: { ...(settings?.duel ?? { rounds: 1, judgeProviderId: null }), judgeProviderId: event.target.value || null },
                })
              }
            >
              <option value="">None — I will judge</option>
              {judgeCandidates.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label} · {provider.model}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Question" htmlFor="duel-question">
          <TextArea
            id="duel-question"
            placeholder="Ask both models the same question…"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                if (canRun) void run(false);
              }
            }}
          />
        </Field>

        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div className="row" style={{ gap: 10 }}>
            <span className="small muted">Rounds</span>
            <Segmented
              ariaLabel="Rounds"
              value={String(rounds)}
              options={[
                { value: '1', label: '1' },
                { value: '2', label: '2' },
                { value: '3', label: '3' },
                { value: '4', label: '4' },
              ]}
              onChange={(value) =>
                void updateSettings({
                  duel: { rounds: Number(value), judgeProviderId: settings?.duel.judgeProviderId ?? null },
                })
              }
            />
            <span className="small faint">
              {rounds === 1 ? 'Single answer each' : 'Later rounds refine after seeing the other answer'}
            </span>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {session ? (
              <Button
                variant="ghost"
                icon="trash"
                onClick={() => {
                  setSession(null);
                  setTurnIndex(0);
                  setError(null);
                }}
              >
                Clear session
              </Button>
            ) : null}
            <Button variant="primary" icon="play" loading={busy} disabled={!canRun} onClick={() => void run(false)}>
              Run duel
            </Button>
          </div>
        </div>
      </div>

      {error ? (
        <Alert tone="danger" icon="warning">
          <strong>Duel failed</strong>
          <span>{error}</span>
        </Alert>
      ) : null}

      {busy ? (
        <div className="card card--pad row" style={{ gap: 10 }}>
          <span className="spinner" aria-hidden="true" />
          <span className="small muted">
            {left?.label} and {right?.label} are answering{rounds > 1 ? ` (${rounds} rounds)` : ''}…
          </span>
        </div>
      ) : null}

      {session && session.turns.length > 1 ? (
        <div className="row" style={{ gap: 6 }}>
          {session.turns.map((turn, index) => (
            <Button
              key={turn.round}
              size="sm"
              variant={index === turnIndex ? 'primary' : 'default'}
              onClick={() => setTurnIndex(index)}
            >
              Round {turn.round}
            </Button>
          ))}
        </div>
      ) : null}

      {activeTurn ? (
        <div className="duel__round">
          <div className="card card--pad">
            <div className="row" style={{ gap: 8 }}>
              <Badge tone="accent">Round {activeTurn.round}</Badge>
              <span className="small muted">{activeTurn.question}</span>
            </div>
          </div>
          <div className="duel__columns">
            {activeTurn.answers.map((answer, index) => (
              <div key={`${answer.providerId}-${index}`} className="card card--pad" style={{ display: 'grid', gap: 10 }}>
                <div className="row" style={{ gap: 8 }}>
                  <Badge>{index === 0 ? 'A' : 'B'}</Badge>
                  <strong style={{ fontSize: 13 }}>{answer.label}</strong>
                  <span className="small faint">
                    {providers.find((provider) => provider.id === answer.providerId)?.model}
                  </span>
                </div>
                {answer.error ? (
                  <Alert tone="danger" icon="warning">
                    <strong>{answer.error.message}</strong>
                    <span className="small faint">Code: {answer.error.code}</span>
                  </Alert>
                ) : (
                  <div className="duel__answer">
                    <Markdown text={answer.text} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {session?.evaluation ? <EvaluationCard evaluation={session.evaluation} judgeId={session.judgeProviderId} /> : null}

      {session && !judged ? (
        <Alert tone="default" icon="info">
          <span className="small">
            No judge model is selected, so no automatic rating was produced. Pick a judge above to get a comparison on
            the next run.
          </span>
        </Alert>
      ) : null}

      {session ? (
        <div className="card card--pad" style={{ display: 'grid', gap: 10 }}>
          <Field
            label="Follow-up question"
            hint="Continues this session: both models see your previous question, their own answer and the other answer."
            htmlFor="duel-follow-up"
          >
            <TextInput
              id="duel-follow-up"
              placeholder="Ask a follow-up to continue the duel…"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
            />
          </Field>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button icon="send" disabled={!canRun} loading={busy} onClick={() => void run(true)}>
              Send follow-up
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function EvaluationCard({ evaluation, judgeId }: { evaluation: DuelEvaluation; judgeId: string | null }) {
  const { providers } = useApp();
  const judge = providers.find((provider) => provider.id === judgeId);
  const winnerLabel =
    evaluation.winner === 'tie' ? 'Tie' : evaluation.winner === 'left' ? 'Answer A wins' : 'Answer B wins';
  return (
    <div className="card card--pad" style={{ display: 'grid', gap: 12, borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)' }}>
      <div className="row" style={{ gap: 8 }}>
        <Icon name="spark" size={16} />
        <strong style={{ fontSize: 13 }}>Judge verdict</strong>
        <Badge tone="accent">{winnerLabel}</Badge>
        {judge ? <span className="small faint">by {judge.label}</span> : null}
      </div>
      <p className="small" style={{ margin: 0 }}>
        {evaluation.summary}
      </p>
      <div className="duel__columns">
        <div style={{ display: 'grid', gap: 8 }}>
          <span className="small muted">Answer A — strengths</span>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {evaluation.leftStrengths.map((item) => (
              <li key={item}>{item}</li>
            ))}
            {evaluation.leftStrengths.length === 0 ? <li className="faint">None listed</li> : null}
          </ul>
          <span className="small muted">Answer A — gaps</span>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {evaluation.leftGaps.map((item) => (
              <li key={item}>{item}</li>
            ))}
            {evaluation.leftGaps.length === 0 ? <li className="faint">None listed</li> : null}
          </ul>
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          <span className="small muted">Answer B — strengths</span>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {evaluation.rightStrengths.map((item) => (
              <li key={item}>{item}</li>
            ))}
            {evaluation.rightStrengths.length === 0 ? <li className="faint">None listed</li> : null}
          </ul>
          <span className="small muted">Answer B — gaps</span>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {evaluation.rightGaps.map((item) => (
              <li key={item}>{item}</li>
            ))}
            {evaluation.rightGaps.length === 0 ? <li className="faint">None listed</li> : null}
          </ul>
        </div>
      </div>
    </div>
  );
}
