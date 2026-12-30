import { z } from 'zod';
import { clampString, parseJsonLoose, stringArray } from '../llm/json';
import { ProviderError } from '../llm/errors';
import type { ChatService } from '../llm/service';
import type {
  ChatMessage,
  InterviewAnswerFeedback,
  InterviewCategory,
  InterviewDifficulty,
  InterviewQuestion,
  InterviewSession,
} from '../../shared/types';

export const CATEGORY_LABELS: Record<InterviewCategory, string> = {
  technical: 'Technical',
  behavioral: 'Behavioural',
  'system-design': 'System design',
  coding: 'Coding',
  hr: 'HR / screening',
};

const DIFFICULTY_LABELS: Record<InterviewDifficulty, string> = {
  junior: 'junior (0–2 years)',
  mid: 'mid-level (2–5 years)',
  senior: 'senior (5+ years)',
};

const QUESTION_SYSTEM_PROMPT = [
  'You are an experienced hiring manager who writes interview questions that are specific, answerable in 3–6 minutes, and free of trick questions.',
  'Return JSON only: an array of objects with exactly these keys:',
  '{"prompt": "the question text", "rubric": ["3-5 key points a strong answer must cover"]}',
  'Do not number the questions, do not add commentary, do not wrap the JSON in prose.',
].join('\n');

export function buildQuestionMessages(
  category: InterviewCategory,
  difficulty: InterviewDifficulty,
  count: number,
): ChatMessage[] {
  return [
    { id: 'q-system', role: 'system', content: QUESTION_SYSTEM_PROMPT, createdAt: 0 },
    {
      id: 'q-user',
      role: 'user',
      content: [
        `Write ${count} ${CATEGORY_LABELS[category].toLowerCase()} interview questions for a ${DIFFICULTY_LABELS[difficulty]} candidate.`,
        category === 'coding'
          ? 'Each question should be a self-contained problem statement a candidate can solve in an editor, including input/output expectations.'
          : 'Each question should invite a concrete example rather than a definition.',
        'Vary the focus across the set. Return the JSON array now.',
      ].join('\n'),
      createdAt: 0,
    },
  ];
}

const questionSchema = z.object({
  prompt: z.string().min(8),
  rubric: z.array(z.string()).default([]),
});

export function parseQuestions(
  raw: string,
  meta: { category: InterviewCategory; difficulty: InterviewDifficulty; count: number },
): InterviewQuestion[] {
  const parsed = parseJsonLoose<unknown>(raw);
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { questions?: unknown }).questions)
      ? ((parsed as { questions: unknown[] }).questions as unknown[])
      : null;
  if (!list) {
    throw new ProviderError('parse', 'The model did not return a list of questions. Try again.', {
      detail: raw.slice(0, 300),
    });
  }
  const questions: InterviewQuestion[] = [];
  for (const [index, entry] of list.slice(0, meta.count).entries()) {
    const candidate = questionSchema.safeParse(entry);
    if (!candidate.success) continue;
    questions.push({
      id: `q${index + 1}-${Math.random().toString(36).slice(2, 8)}`,
      category: meta.category,
      difficulty: meta.difficulty,
      prompt: candidate.data.prompt.trim(),
      rubric: stringArray(candidate.data.rubric, 6),
    });
  }
  if (questions.length === 0) {
    throw new ProviderError('parse', 'The model returned questions in an unusable format. Try again.');
  }
  return questions;
}

const EVALUATION_SYSTEM_PROMPT = [
  'You interview candidates and give blunt, useful feedback on their answers.',
  'Be specific and reference what the candidate actually wrote. Never invent experience they did not mention.',
  'Return JSON only with exactly these keys:',
  '{"score": 0-100, "strengths": ["..."], "gaps": ["..."], "modelAnswer": "a strong answer in 120-200 words", "followUp": "one probing question"}',
].join('\n');

export function buildEvaluationMessages(question: InterviewQuestion, answer: string): ChatMessage[] {
  const rubric = question.rubric.length > 0 ? `\nWhat a strong answer covers:\n- ${question.rubric.join('\n- ')}` : '';
  return [
    { id: 'e-system', role: 'system', content: EVALUATION_SYSTEM_PROMPT, createdAt: 0 },
    {
      id: 'e-user',
      role: 'user',
      content: [
        `Question (${CATEGORY_LABELS[question.category]}, ${question.difficulty}):`,
        question.prompt,
        rubric,
        '',
        'Candidate answer:',
        '"""',
        answer.trim(),
        '"""',
        '',
        'Score the answer against the rubric. Return the JSON object now.',
      ].join('\n'),
      createdAt: 0,
    },
  ];
}

const feedbackSchema = z.object({
  // Deliberately unconstrained here: an out-of-range score from a model is
  // clamped, not treated as a failure, so the user still gets their feedback.
  score: z.coerce.number(),
  strengths: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  modelAnswer: z.string().default(''),
  followUp: z.string().default(''),
});

export function verdictFor(score: number): InterviewAnswerFeedback['verdict'] {
  if (score < 50) return 'weak';
  if (score < 70) return 'adequate';
  if (score < 85) return 'strong';
  return 'excellent';
}

export function parseFeedback(raw: string): InterviewAnswerFeedback {
  const parsed = parseJsonLoose<unknown>(raw);
  const validated = feedbackSchema.parse(parsed);
  const score = Math.max(0, Math.min(100, Math.round(validated.score)));
  return {
    score,
    verdict: verdictFor(score),
    strengths: stringArray(validated.strengths, 6),
    gaps: stringArray(validated.gaps, 6),
    modelAnswer: clampString(validated.modelAnswer),
    followUp: clampString(validated.followUp),
  };
}

export function buildSummaryMessages(session: InterviewSession): ChatMessage[] {
  const transcript = session.turns
    .map((turn, index) => {
      const score = turn.feedback ? `${turn.feedback.score}/100` : 'not scored';
      const gaps = turn.feedback?.gaps.length ? `\nGaps: ${turn.feedback.gaps.join('; ')}` : '';
      return `Q${index + 1}. ${turn.question.prompt}\nCandidate: ${turn.answer}\nScore: ${score}${gaps}`;
    })
    .join('\n\n');
  return [
    {
      id: 's-system',
      role: 'system',
      content:
        'You coach candidates. Write a concise debrief in Markdown with these sections: Overall, What went well, Recurring gaps, Practice plan (3 concrete drills). Maximum 350 words. Be specific to the transcript.',
      createdAt: 0,
    },
    {
      id: 's-user',
      role: 'user',
      content: `Session: ${CATEGORY_LABELS[session.category]}, ${DIFFICULTY_LABELS[session.difficulty]}.\n\n${transcript}`,
      createdAt: 0,
    },
  ];
}

export class InterviewService {
  constructor(private readonly chat: ChatService) {}

  async generate(args: {
    providerId: string;
    category: InterviewCategory;
    difficulty: InterviewDifficulty;
    count: number;
  }): Promise<InterviewQuestion[]> {
    const count = Math.max(1, Math.min(10, Math.round(args.count)));
    const result = await this.chat.complete({
      providerId: args.providerId,
      messages: buildQuestionMessages(args.category, args.difficulty, count),
      jsonMode: true,
      temperature: 0.7,
      maxTokens: 1400,
      systemPrompt: 'You generate interview questions as JSON. Never return prose.',
    });
    return parseQuestions(result.text, { category: args.category, difficulty: args.difficulty, count });
  }

  async evaluate(args: {
    providerId: string;
    question: InterviewQuestion;
    answer: string;
  }): Promise<InterviewAnswerFeedback> {
    if (args.answer.trim().length < 10) {
      throw new ProviderError('bad_request', 'Write at least a sentence before asking for feedback.');
    }
    const result = await this.chat.complete({
      providerId: args.providerId,
      messages: buildEvaluationMessages(args.question, args.answer),
      jsonMode: true,
      temperature: 0.3,
      maxTokens: 1200,
      systemPrompt: 'You evaluate interview answers and return JSON only.',
    });
    return parseFeedback(result.text);
  }

  async summary(session: InterviewSession): Promise<string> {
    if (session.turns.length === 0) {
      throw new ProviderError('bad_request', 'Answer at least one question before requesting a debrief.');
    }
    const result = await this.chat.complete({
      providerId: session.providerId,
      messages: buildSummaryMessages(session),
      temperature: 0.4,
      maxTokens: 900,
      systemPrompt: 'You write interview debriefs in Markdown.',
    });
    return result.text.trim();
  }
}
