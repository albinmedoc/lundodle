export const SET_SIZE = 10;
export const QUESTION_TYPE_NAMES = ['point', 'identify', 'neighbour', 'route'] as const;
const QUESTION_TYPES: ReadonlySet<string> = new Set(QUESTION_TYPE_NAMES);
export const isQuestionType = (value: unknown): value is typeof QUESTION_TYPE_NAMES[number] => typeof value === 'string' && QUESTION_TYPES.has(value);
