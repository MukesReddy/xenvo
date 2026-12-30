import { z } from 'zod';
import { toSerializedError } from '../../shared/ipc';
import { parseJsonLoose, stringArray } from '../llm/json';
import type { ChatService } from '../llm/service';
import type {
  ChatMessage,
  DuelEvaluation,
  DuelRunArgs,
  DuelSessionResult,
  DuelTurn,
} from '../../shared/types';

export const EVALUATION_SYSTEM_PROMPT = [
  'You are an impartial evaluator comparing two AI answers to the same question.',
  'Judge substance, correctness, completeness, structure and usefulness. Ignore length and style flourishes.',
  'Return JSON only, matching exactly this shape:',
  '{"winner":"left"|"right"|"tie","summary":"2-4 sentence comparison","leftStrengths":["..."],"rightStrengths":["..."],"leftGaps":["..."],"rightGaps":["..."]}',
  'Each array holds at most 4 short items.',
].join('\n');

const evaluationSchema = z.object({
  winner: z.enum(['left', 'right', 'tie']).catch('tie'),
  summary: z.string().min(1),
  leftStrengths: z.array(z.string()).default([]),
  rightStrengths: z.array(z.string()).default([]),
  leftGaps: z.array(z.string()).default([]),
  rightGaps: z.array(z.string()).default([]),
});

export function parseEvaluation(raw: string): DuelEvaluation {
  const parsed = parseJsonLoose<unknown>(raw);
  const validated = evaluationSchema.parse(parsed);
  return {
    winner: validated.winner,
    summary: validated.summary.trim(),
    leftStrengths: stringArray(validated.leftStrengths, 4),
    rightStrengths: stringArray(validated.rightStrengths, 4),
    leftGaps: stringArray(validated.leftGaps, 4),
    rightGaps: stringArray(validated.rightGaps, 4),
  };
}

/**
 * Builds the message list for one side of a duel round. Each model only ever
 * sees its own previous answers plus (from round 2) the opponent's previous
 * answer, so the comparison stays fair.
 */
export function buildDuelMessages(side: 'left' | 'right', args: DuelRunArgs, round: number): ChatMessage[] {
  const messages: ChatMessage[] = [];
  const history = args.history ?? [];
  const ownId = side === 'left' ? args.leftProviderId : args.rightProviderId;

  for (const turn of history) {
    messages.push({ id: `q-${turn.round}`, role: 'user', content: turn.question, createdAt: 0 });
    const own = turn.answers.find((answer) => answer.providerId === ownId);
    if (own?.text) {
      messages.push({ id: `a-${turn.round}`, role: 'assistant', content: own.text, createdAt: 0 });
    }
  }

  if (round === 1) {
    messages.push({ id: 'q-1', role: 'user', content: args.question, createdAt: 0 });
    return messages;
  }

  const opposite = side === 'left' ? 'right' : 'left';
  const previous = history[history.length - 1];
  const opponentAnswer = previous?.answers.find(
    (answer) => answer.providerId === (opposite === 'left' ? args.leftProviderId : args.rightProviderId),
  );
  const refinement = [
    `Question: ${args.question}`,
    '',
    `Your previous answer is above. The other model answered:`,
    '"""',
    opponentAnswer?.text ?? '(no answer)',
    '"""',
    '',
    `This is round ${round}. Produce a final, improved answer that fixes anything you got wrong and covers what the other answer covered better. Do not refer to "the other model" or to this instruction — answer the question directly.`,
  ].join('\n');

  messages.push({ id: `q-${round}`, role: 'user', content: refinement, createdAt: 0 });
  return messages;
}

export function buildJudgeMessages(turn: DuelTurn, leftLabel: string, rightLabel: string): ChatMessage[] {
  const left = turn.answers[0];
  const right = turn.answers[1];
  const user = [
    `Question: ${turn.question}`,
    '',
    `Answer A (${leftLabel}):`,
    '"""',
    left?.text ?? '(failed to answer)',
    '"""',
    '',
    `Answer B (${rightLabel}):`,
    '"""',
    right?.text ?? '(failed to answer)',
    '"""',
    '',
    'Return the JSON comparison now.',
  ].join('\n');
  return [
    { id: 'judge-system', role: 'system', content: EVALUATION_SYSTEM_PROMPT, createdAt: 0 },
    { id: 'judge-user', role: 'user', content: user, createdAt: 0 },
  ];
}

export class DuelService {
  constructor(private readonly chat: ChatService) {}

  async run(args: DuelRunArgs): Promise<DuelSessionResult> {
    const rounds = Math.max(1, Math.min(4, Math.round(args.rounds)));
    const history = [...(args.history ?? [])];
    const turns: DuelTurn[] = [];

    for (let round = 1; round <= rounds; round += 1) {
      const messagesFor = (side: 'left' | 'right') =>
        buildDuelMessages(side, { ...args, history: [...history, ...turns] }, round);

      const runSide = async (
        side: 'left' | 'right',
        providerId: string,
      ): Promise<DuelTurn['answers'][number]> => {
        const provider = this.chat.provider(providerId);
        try {
          const result = await this.chat.complete({
            providerId,
            messages: messagesFor(side),
            maxTokens: Math.max(provider.maxTokens, 800),
          });
          return { providerId, label: provider.label, text: result.text };
        } catch (error) {
          return { providerId, label: provider.label, text: '', error: toSerializedError(error, { providerId }) };
        }
      };

      const [left, right] = await Promise.all([
        runSide('left', args.leftProviderId),
        runSide('right', args.rightProviderId),
      ] as const);

      const turn: DuelTurn = { round, question: args.question, answers: [left, right] };
      turns.push(turn);
      if (left.error && right.error) break;
    }

    const judgeProviderId = args.judgeProviderId ?? null;
    let evaluation: DuelEvaluation | null = null;
    if (judgeProviderId) {
      const last = turns[turns.length - 1];
      if (last) {
        const judge = this.chat.provider(judgeProviderId);
        const leftLabel = last.answers[0]?.label ?? 'A';
        const rightLabel = last.answers[1]?.label ?? 'B';
        const result = await this.chat.complete({
          providerId: judgeProviderId,
          messages: buildJudgeMessages(last, leftLabel, rightLabel),
          jsonMode: true,
          temperature: 0,
          maxTokens: 900,
          systemPrompt:
            'You are an impartial evaluator. Return only the JSON object requested. ' +
            (judge.systemPrompt ? `House style: ${judge.systemPrompt}` : ''),
        });
        evaluation = parseEvaluation(result.text);
      }
    }

    return { turns, evaluation, judgeProviderId };
  }
}
