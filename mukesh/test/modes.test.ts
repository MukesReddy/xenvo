import { describe, expect, it, vi } from 'vitest';
import {
  DuelService,
  buildDuelMessages,
  buildJudgeMessages,
  parseEvaluation,
} from '../src/main/modes/duel';
import {
  InterviewService,
  buildEvaluationMessages,
  buildQuestionMessages,
  parseFeedback,
  parseQuestions,
  verdictFor,
} from '../src/main/modes/interview';
import type { ChatService } from '../src/main/llm/service';
import type { DuelRunArgs, DuelTurn, InterviewQuestion } from '../src/shared/types';
import { ProviderError } from '../src/main/llm/errors';

const args: DuelRunArgs = {
  leftProviderId: 'left',
  rightProviderId: 'right',
  question: 'Explain CAP theorem',
  rounds: 1,
};

function fakeChat(responder: (providerId: string, call: number) => string): {
  chat: ChatService;
  calls: { providerId: string; messages: unknown }[];
} {
  const calls: { providerId: string; messages: unknown }[] = [];
  const counts = new Map<string, number>();
  const stub = {
    provider: (id: string) => ({
      id,
      label: id === 'left' ? 'Left model' : id === 'judge' ? 'Judge' : 'Right model',
      kind: 'openai',
      authMethod: 'apiKey',
      model: 'gpt-4o',
      models: [],
      temperature: 0.7,
      maxTokens: 1024,
      systemPrompt: '',
      createdAt: 0,
      updatedAt: 0,
    }),
    complete: async (request: { providerId: string; messages: unknown[] }) => {
      const count = (counts.get(request.providerId) ?? 0) + 1;
      counts.set(request.providerId, count);
      calls.push({ providerId: request.providerId, messages: request.messages });
      return { text: responder(request.providerId, count), model: 'gpt-4o', elapsedMs: 5 };
    },
  };
  return { chat: stub as unknown as ChatService, calls };
}

describe('duel message building', () => {
  it('round one contains only the question', () => {
    const messages = buildDuelMessages('left', args, 1);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.content).toBe('Explain CAP theorem');
  });

  it('later rounds include the opponent answer and a refinement instruction', () => {
    const history: DuelTurn[] = [
      {
        round: 1,
        question: 'Explain CAP theorem',
        answers: [
          { providerId: 'left', label: 'L', text: 'LEFT ANSWER' },
          { providerId: 'right', label: 'R', text: 'RIGHT ANSWER' },
        ],
      },
    ];
    const leftRound2 = buildDuelMessages('left', { ...args, history }, 2);
    const last = leftRound2[leftRound2.length - 1]?.content ?? '';
    expect(last).toContain('RIGHT ANSWER');
    expect(last).toContain('round 2');
    // The left model's own previous answer is present as an assistant turn.
    expect(leftRound2.some((message) => message.role === 'assistant' && message.content === 'LEFT ANSWER')).toBe(true);
  });

  it('judge prompt labels both answers', () => {
    const messages = buildJudgeMessages(
      {
        round: 1,
        question: 'Q',
        answers: [
          { providerId: 'left', label: 'Left model', text: 'A text' },
          { providerId: 'right', label: 'Right model', text: 'B text' },
        ],
      },
      'Left model',
      'Right model',
    );
    expect(messages[0]?.role).toBe('system');
    expect(messages[1]?.content).toContain('Answer A (Left model)');
    expect(messages[1]?.content).toContain('Answer B (Right model)');
  });
});

describe('duel evaluation parsing', () => {
  it('parses a well-formed verdict', () => {
    const evaluation = parseEvaluation(
      JSON.stringify({
        winner: 'left',
        summary: 'A is tighter.',
        leftStrengths: ['precise'],
        rightStrengths: ['thorough'],
        leftGaps: [],
        rightGaps: ['verbose'],
      }),
    );
    expect(evaluation.winner).toBe('left');
    expect(evaluation.rightGaps).toEqual(['verbose']);
  });

  it('tolerates code fences and unknown winner values', () => {
    const evaluation = parseEvaluation('```json\n{"winner":"both","summary":"close"}\n```');
    expect(evaluation.winner).toBe('tie');
    expect(evaluation.summary).toBe('close');
  });

  it('throws a parse error for non-JSON output', () => {
    expect(() => parseEvaluation('The better answer is A.')).toThrow(ProviderError);
  });
});

describe('DuelService', () => {
  it('runs one round for both providers', async () => {
    const { chat, calls } = fakeChat((providerId) => `${providerId} answer`);
    const result = await new DuelService(chat).run({ ...args, rounds: 1 });
    expect(result.turns).toHaveLength(1);
    expect(result.turns[0]?.answers.map((answer) => answer.text)).toEqual(['left answer', 'right answer']);
    expect(calls.map((call) => call.providerId).sort()).toEqual(['left', 'right']);
    expect(result.evaluation).toBeNull();
  });

  it('runs the configured number of rounds and clamps out-of-range values', async () => {
    const { chat } = fakeChat((providerId, call) => `${providerId} round ${call}`);
    const result = await new DuelService(chat).run({ ...args, rounds: 99 });
    expect(result.turns).toHaveLength(4);
    expect(result.turns[3]?.answers[0]?.text).toContain('round 4');
  });

  it('records a provider failure without aborting the other side', async () => {
    const stub = {
      provider: (id: string) => ({
        id,
        label: id,
        kind: 'openai',
        authMethod: 'apiKey',
        model: 'm',
        models: [],
        temperature: 0.7,
        maxTokens: 1024,
        systemPrompt: '',
        createdAt: 0,
        updatedAt: 0,
      }),
      complete: async (request: { providerId: string }) => {
        if (request.providerId === 'right') {
          throw new ProviderError('rate_limit', 'slow down', { retryable: true });
        }
        return { text: 'fine', model: 'm', elapsedMs: 1 };
      },
    } as unknown as ChatService;
    const result = await new DuelService(stub).run(args);
    expect(result.turns[0]?.answers[0]?.text).toBe('fine');
    expect(result.turns[0]?.answers[1]?.error?.code).toBe('rate_limit');
  });

  it('asks the judge for a verdict when one is configured', async () => {
    const { chat, calls } = fakeChat((providerId) => {
      if (providerId === 'judge') {
        return JSON.stringify({ winner: 'right', summary: 'B wins', leftGaps: ['vague'] });
      }
      return `${providerId} answer`;
    });
    const result = await new DuelService(chat).run({ ...args, judgeProviderId: 'judge' });
    expect(result.judgeProviderId).toBe('judge');
    expect(result.evaluation?.winner).toBe('right');
    expect(result.evaluation?.leftGaps).toEqual(['vague']);
    expect(calls.some((call) => call.providerId === 'judge')).toBe(true);
  });

  it('skips evaluation when the judge returns unusable JSON', async () => {
    const { chat } = fakeChat((providerId) =>
      providerId === 'judge' ? 'I refuse to produce JSON.' : 'answer',
    );
    await expect(new DuelService(chat).run({ ...args, judgeProviderId: 'judge' })).rejects.toMatchObject({
      code: 'parse',
    });
  });
});

describe('interview question parsing', () => {
  const meta = { category: 'technical' as const, difficulty: 'mid' as const, count: 3 };
  const valid = [
    { prompt: 'Explain how a hash map resolves collisions in practice.', rubric: ['chaining', 'open addressing'] },
    { prompt: 'How would you debug a memory leak in a long-running Node service?', rubric: ['heap snapshots'] },
  ];

  it('accepts a plain array', () => {
    const questions = parseQuestions(JSON.stringify(valid), meta);
    expect(questions).toHaveLength(2);
    expect(questions[0]?.rubric).toEqual(['chaining', 'open addressing']);
    expect(questions.every((question) => question.category === 'technical')).toBe(true);
    expect(new Set(questions.map((question) => question.id)).size).toBe(2);
  });

  it('accepts a wrapped object', () => {
    expect(parseQuestions(JSON.stringify({ questions: valid }), meta)).toHaveLength(2);
  });

  it('caps the number of questions at the requested count', () => {
    expect(parseQuestions(JSON.stringify(valid), { ...meta, count: 1 })).toHaveLength(1);
  });

  it('skips unusable entries but keeps the valid ones', () => {
    const mixed = [...valid, { prompt: 'short' }, null, 42];
    expect(parseQuestions(JSON.stringify(mixed), meta)).toHaveLength(2);
  });

  it('throws when nothing usable came back', () => {
    expect(() => parseQuestions('Sorry, I cannot help.', meta)).toThrow(ProviderError);
    expect(() => parseQuestions(JSON.stringify([{ prompt: 'no' }]), meta)).toThrow(ProviderError);
  });

  it('embeds category, seniority and JSON instructions in the prompt', () => {
    const messages = buildQuestionMessages('system-design', 'senior', 4);
    expect(messages[0]?.content).toContain('JSON');
    expect(messages[1]?.content).toContain('system design');
    expect(messages[1]?.content).toContain('senior');
    expect(messages[1]?.content).toContain('4');
  });
});

describe('interview feedback parsing', () => {
  it('clamps the score and derives a verdict', () => {
    expect(parseFeedback(JSON.stringify({ score: 91, strengths: ['clear'], gaps: [] })).verdict).toBe('excellent');
    expect(parseFeedback(JSON.stringify({ score: 120 })).score).toBe(100);
    expect(parseFeedback(JSON.stringify({ score: -5 })).score).toBe(0);
  });

  it('maps verdict thresholds', () => {
    expect(verdictFor(10)).toBe('weak');
    expect(verdictFor(55)).toBe('adequate');
    expect(verdictFor(75)).toBe('strong');
    expect(verdictFor(95)).toBe('excellent');
  });

  it('rejects feedback without a numeric score', () => {
    expect(() => parseFeedback(JSON.stringify({ strengths: ['a'] }))).toThrow();
  });

  it('includes the rubric in the evaluation request', () => {
    const question: InterviewQuestion = {
      id: 'q1',
      category: 'behavioral',
      difficulty: 'mid',
      prompt: 'Tell me about a conflict you resolved.',
      rubric: ['situation', 'action', 'result'],
    };
    const messages = buildEvaluationMessages(question, 'I listened first.');
    expect(messages[1]?.content).toContain('situation');
    expect(messages[1]?.content).toContain('I listened first.');
  });
});

describe('InterviewService', () => {
  it('generates questions through the chat service with JSON mode', async () => {
    const complete = vi.fn(async () => ({
      text: JSON.stringify([
        { prompt: 'Describe event loop starvation and how you would detect it.', rubric: ['metrics'] },
      ]),
      model: 'm',
      elapsedMs: 1,
    }));
    const service = new InterviewService({ complete } as unknown as ChatService);
    const questions = await service.generate({
      providerId: 'p',
      category: 'technical',
      difficulty: 'mid',
      count: 3,
    });
    expect(questions).toHaveLength(1);
    const call = complete.mock.calls[0] as unknown as [{ jsonMode: boolean }];
    expect(call[0].jsonMode).toBe(true);
  });

  it('refuses to score an empty answer', async () => {
    const service = new InterviewService({ complete: vi.fn() } as unknown as ChatService);
    await expect(
      service.evaluate({
        providerId: 'p',
        question: {
          id: 'q',
          category: 'hr',
          difficulty: 'junior',
          prompt: 'Why this role?',
          rubric: [],
        },
        answer: '   ',
      }),
    ).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('refuses a debrief with no answers', async () => {
    const service = new InterviewService({ complete: vi.fn() } as unknown as ChatService);
    await expect(
      service.summary({
        id: 's',
        providerId: 'p',
        category: 'technical',
        difficulty: 'mid',
        turns: [],
        summary: null,
        createdAt: 0,
        updatedAt: 0,
      }),
    ).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('summarises a session that has turns', async () => {
    const complete = vi.fn(async () => ({ text: '## Overall\nGood.', model: 'm', elapsedMs: 1 }));
    const service = new InterviewService({ complete } as unknown as ChatService);
    const summary = await service.summary({
      id: 's',
      providerId: 'p',
      category: 'behavioral',
      difficulty: 'senior',
      turns: [
        {
          question: { id: 'q', category: 'behavioral', difficulty: 'senior', prompt: 'Conflict?', rubric: [] },
          answer: 'I mediated.',
          feedback: {
            score: 78,
            verdict: 'strong',
            strengths: ['empathy'],
            gaps: ['numbers'],
            modelAnswer: 'A',
            followUp: 'What was the outcome?',
          },
          createdAt: 1,
        },
      ],
      summary: null,
      createdAt: 0,
      updatedAt: 0,
    });
    expect(summary).toContain('Overall');
    const call = complete.mock.calls[0] as unknown as [{ messages: { content: string }[] }];
    expect(call[0].messages[1]?.content).toContain('I mediated.');
    expect(call[0].messages[1]?.content).toContain('78/100');
  });
});
