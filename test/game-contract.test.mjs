import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUESTION_TYPE_NAMES, SET_SIZE } from '../src/app/game-contract.mts';
import { TYPES } from '../src/app/questions.mts';
import { SET_SIZE as DAILY_SET_SIZE } from '../src/app/daily.mts';

test('question implementations and daily set size match the shared game contract', () => {
  assert.deepEqual(Object.keys(TYPES).sort(), [...QUESTION_TYPE_NAMES].sort());
  assert.equal(DAILY_SET_SIZE, SET_SIZE);
});
