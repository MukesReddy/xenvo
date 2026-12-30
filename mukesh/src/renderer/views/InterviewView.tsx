import { useEffect, useMemo, useState, type JSX } from 'react';
import { useApp } from '../state/store';
import { Markdown } from '../components/Markdown';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  ProgressBar,
  Segmented,
  Spinner,
  TextArea,
} from '../components/ui';
import { Icon } from '../components/Icon';
import type {
  InterviewAnswerFeedback,
  InterviewCategory,
  InterviewDifficulty,
  InterviewQuestion,
  InterviewSession,
  InterviewTurn,
} from '../../shared/types';

const CATEGORY_LABELS: Record<InterviewCategory, string> = {
  technical: 'Technical',
  behavioral: 'Behavioural',
  'system-design': 'System design',
  coding: 'Coding',
  hr: 'HR / screening',
};

const STORAGE_KEY = 'mukesh.interview.session.v1';

export function InterviewView(): JSX.Element {
  const { providers, settings, updateSettings, toast, setView } = useApp();
  const [providerId, setProviderId] = useState(settings?.defaultProviderId ?? providers[0]?.id ?? '');
  const [category, setCategory] = useState<InterviewCategory>(settings?.interview.category ?? 'technical');
  const [difficulty, setDifficulty] = useState<InterviewDifficulty>(settings?.interview.difficulty ?? 'mid');
  const [count, setCount] = useState(settings?.interview.questionsPerSession ?? 5);
  const [questions, setQuestions] = useState<InterviewQuestion[]>([]);
  const [turns, setTurns] = useState<InterviewTurn[]>([]);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const [generating, setGenerating] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [summarising, setSummarising] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Restore the last session so a restart does not lose progress.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        questions: InterviewQuestion[];
        turns: InterviewTurn[];
        summary: string | null;
        providerId: string;
      };
      if (Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        setQuestions(parsed.questions);
        setTurns(parsed.turns ?? []);
        setSummary(parsed.summary ?? null);
        if (parsed.providerId) setProviderId(parsed.providerId);
      }
    } catch {
      /* ignore corrupt local cache */
    }
  }, []);

  useEffect(() => {
    if (questions.length === 0) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ questions, turns, summary, providerId }));
    } catch {
      /* quota errors are not fatal */
    }
  }, [questions, turns, summary, providerId]);

  const current = questions[index];
  const currentTurn = turns.find((turn) => turn.question.id === current?.id);
  const answered = turns.filter((turn) => turn.feedback).length;
  const provider = providers.find((entry) => entry.id === providerId);

  const session = useMemo<InterviewSession | null>(() => {
    if (questions.length === 0) return null;
    return {
      id: 'local',
      providerId,
      category,
      difficulty,
      turns,
      summary,
      createdAt: turns[0]?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    };
  }, [questions.length, providerId, category, difficulty, turns, summary]);

  useEffect(() => {
    void updateSettings({
      interview: { category, difficulty, questionsPerSession: count },
    });
    // Only persist when the setup changes, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, difficulty, count]);

  async function start(): Promise<void> {
    if (!providerId) {
      toast.error('Select the model that will run the interview.');
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const result = await window.mukesh.interview.generate({ providerId, category, difficulty, count });
      if (!result.ok) {
        setError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      setQuestions(result.value);
      setTurns([]);
      setIndex(0);
      setAnswer('');
      setSummary(null);
    } finally {
      setGenerating(false);
    }
  }

  async function submitAnswer(): Promise<void> {
    if (!current || !providerId) return;
    const trimmed = answer.trim();
    if (trimmed.length < 10) {
      toast.error('Write at least a sentence before asking for feedback.');
      return;
    }
    setScoring(true);
    setError(null);
    try {
      const result = await window.mukesh.interview.evaluate({ providerId, question: current, answer: trimmed });
      if (!result.ok) {
        setError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      setTurns((currentTurns) => {
        const without = currentTurns.filter((turn) => turn.question.id !== current.id);
        return [
          ...without,
          { question: current, answer: trimmed, feedback: result.value, createdAt: Date.now() },
        ].sort((a, b) => a.createdAt - b.createdAt);
      });
    } finally {
      setScoring(false);
    }
  }

  async function finish(): Promise<void> {
    if (!session) return;
    setSummarising(true);
    setError(null);
    try {
      const result = await window.mukesh.interview.summary(session);
      if (!result.ok) {
        setError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      setSummary(result.value);
      toast.success('Debrief ready.');
    } finally {
      setSummarising(false);
    }
  }

  function reset(): void {
    setQuestions([]);
    setTurns([]);
    setIndex(0);
    setAnswer('');
    setSummary(null);
    setError(null);
  }

  if (providers.length === 0) {
    return (
      <EmptyState
        icon="interview"
        title="Connect a provider to practise interviews"
        body="The interviewer, the scoring and the debrief all run on a model you choose."
        actions={
          <Button variant="primary" icon="plug" onClick={() => setView('providers')}>
            Open providers
          </Button>
        }
      />
    );
  }

  if (questions.length === 0) {
    return (
      <div className="col" style={{ gap: 16, maxWidth: 860 }}>
        <div className="card card--pad" style={{ display: 'grid', gap: 14 }}>
          <div>
            <h3 className="card__title">Set up a mock interview</h3>
            <p className="card__hint">
              Questions are generated by your model for the category and seniority you pick. Nothing is pre-written or
              bundled.
            </p>
          </div>
          <div className="grid-2">
            <Field label="Interviewer model" htmlFor="interview-provider">
              <select
                id="interview-provider"
                className="select"
                value={providerId}
                onChange={(event) => setProviderId(event.target.value)}
              >
                {providers.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label} · {entry.model}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Questions" htmlFor="interview-count">
              <Segmented
                ariaLabel="Number of questions"
                value={String(count)}
                options={[
                  { value: '3', label: '3' },
                  { value: '5', label: '5' },
                  { value: '7', label: '7' },
                  { value: '10', label: '10' },
                ]}
                onChange={(value) => setCount(Number(value))}
              />
            </Field>
          </div>
          <Field label="Category">
            <Segmented
              ariaLabel="Interview category"
              value={category}
              options={(Object.keys(CATEGORY_LABELS) as InterviewCategory[]).map((key) => ({
                value: key,
                label: CATEGORY_LABELS[key],
              }))}
              onChange={(value) => setCategory(value)}
            />
          </Field>
          <Field label="Seniority">
            <Segmented
              ariaLabel="Seniority"
              value={difficulty}
              options={[
                { value: 'junior', label: 'Junior' },
                { value: 'mid', label: 'Mid' },
                { value: 'senior', label: 'Senior' },
              ]}
              onChange={(value) => setDifficulty(value)}
            />
          </Field>
          {error ? (
            <Alert tone="danger" icon="warning">
              <span>{error}</span>
            </Alert>
          ) : null}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="primary" icon="play" loading={generating} onClick={() => void start()}>
              Start interview
            </Button>
          </div>
        </div>
        <Alert tone="default" icon="info">
          <span className="small">
            Use this to prepare, not to simulate a real interview. Nothing is submitted anywhere; transcript data stays in
            this application&apos;s local storage and is sent only to {provider?.label ?? 'your provider'} when scoring.
          </span>
        </Alert>
      </div>
    );
  }

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="card card--pad" style={{ display: 'grid', gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 8 }}>
            <Badge tone="accent">{CATEGORY_LABELS[category]}</Badge>
            <Badge>{difficulty}</Badge>
            <span className="small faint">{provider?.label}</span>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <Button size="sm" variant="ghost" icon="trash" onClick={reset}>
              New session
            </Button>
            <Button size="sm" icon="check" loading={summarising} onClick={() => void finish()} disabled={turns.length === 0}>
              Finish &amp; get debrief
            </Button>
          </div>
        </div>
        <ProgressBar value={answered} max={questions.length} label={`${answered} of ${questions.length} answered`} />
      </div>

      {error ? (
        <Alert tone="danger" icon="warning">
          <span>{error}</span>
        </Alert>
      ) : null}

      {current ? (
        <>
          <div className="card card--pad" style={{ display: 'grid', gap: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small muted">
                Question {index + 1} of {questions.length}
              </span>
              <div className="row" style={{ gap: 6 }}>
                <Button size="sm" disabled={index === 0} onClick={() => setIndex((value) => Math.max(0, value - 1))}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  disabled={index >= questions.length - 1}
                  onClick={() => setIndex((value) => Math.min(questions.length - 1, value + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6 }}>{current.prompt}</p>

            <Field
              label="Your answer"
              hint="Type as you would speak it in an interview. Feedback compares it against a rubric you cannot see yet."
              htmlFor="interview-answer"
            >
              <TextArea
                id="interview-answer"
                style={{ minHeight: 150 }}
                placeholder="Structure your answer: situation, action, result…"
                value={currentTurn ? currentTurn.answer : answer}
                onChange={(event) => {
                  if (currentTurn) {
                    setTurns((currentTurns) =>
                      currentTurns.map((turn) =>
                        turn.question.id === current.id ? { ...turn, answer: event.target.value } : turn,
                      ),
                    );
                  } else {
                    setAnswer(event.target.value);
                  }
                }}
              />
            </Field>

            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small faint">{currentTurn ? 'Saved answer — re-score after editing.' : 'Not scored yet.'}</span>
              <Button
                variant="primary"
                icon="spark"
                loading={scoring}
                disabled={!(currentTurn ? currentTurn.answer.trim() : answer.trim())}
                onClick={() => void submitAnswer()}
              >
                {currentTurn ? 'Re-score answer' : 'Get feedback'}
              </Button>
            </div>
          </div>

          {scoring ? (
            <div className="card card--pad">
              <Spinner label="Scoring your answer against the rubric…" />
            </div>
          ) : null}

          {currentTurn?.feedback ? <FeedbackCard feedback={currentTurn.feedback} rubric={current.rubric} /> : null}
        </>
      ) : null}

      {summary ? (
        <div className="card card--pad" style={{ display: 'grid', gap: 10 }}>
          <div className="row" style={{ gap: 8 }}>
            <Icon name="spark" size={16} />
            <strong style={{ fontSize: 13 }}>Session debrief</strong>
          </div>
          <Markdown text={summary} />
        </div>
      ) : null}
    </div>
  );
}

function FeedbackCard({
  feedback,
  rubric,
}: {
  feedback: InterviewAnswerFeedback;
  rubric: string[];
}) {
  return (
    <div className="card card--pad" style={{ display: 'grid', gap: 14 }}>
      <div className="row" style={{ gap: 14 }}>
        <div className={`score score--${feedback.verdict}`}>{feedback.score}</div>
        <div style={{ display: 'grid', gap: 2 }}>
          <strong style={{ fontSize: 13, textTransform: 'capitalize' }}>{feedback.verdict} answer</strong>
          <span className="small muted">Scored out of 100 against the interview rubric.</span>
        </div>
      </div>
      <div className="grid-2">
        <div style={{ display: 'grid', gap: 6 }}>
          <span className="small muted">What worked</span>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {feedback.strengths.length === 0 ? <li className="faint">Nothing listed</li> : null}
            {feedback.strengths.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <div style={{ display: "grid", gap: 6 }}>
          <span className="small muted">What to improve</span>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {feedback.gaps.length === 0 ? <li className="faint">Nothing listed</li> : null}
            {feedback.gaps.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
      {feedback.modelAnswer ? (
        <div style={{ display: 'grid', gap: 6 }}>
          <span className="small muted">A strong answer</span>
          <div className="duel__answer" style={{ maxHeight: 320 }}>
            <Markdown text={feedback.modelAnswer} />
          </div>
        </div>
      ) : null}
      {rubric.length > 0 ? (
        <div style={{ display: 'grid', gap: 6 }}>
          <span className="small muted">Rubric</span>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {rubric.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {feedback.followUp ? (
        <Alert tone="accent" icon="info">
          <strong className="small">Likely follow-up</strong>
          <span className="small">{feedback.followUp}</span>
        </Alert>
      ) : null}
    </div>
  );
}
