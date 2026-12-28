import { expect, test } from 'vitest';
import { lookChanged, type Look } from './look-diff';

const look = (tag: string, box: string, color: string): Look => ({
  names: ['color', 'top'],
  values: [color, '0px'],
  styles: ['0 1'],
  elements: [[tag, box, 0]],
});
const button = look('button', '0 0 10 10', 'red');

test('the same screen has no differences, also when its styles are numbered otherwise', () => {
  expect(lookChanged(button, button)).toEqual([]);
  const after: Look = {
    names: ['color', 'top'],
    values: ['0px', 'blue', 'red'],
    styles: ['1 0', '2 0'],
    elements: [['button', '0 0 10 10', 1]],
  };
  expect(lookChanged(button, after)).toEqual([]);
});

test('names the box, the property and the tag that changed', () => {
  expect(lookChanged(button, look('button', '0 1 10 10', 'red'))).toEqual([
    '#0 button: box 0 0 10 10 → 0 1 10 10',
  ]);
  expect(lookChanged(button, look('button', '0 0 10 10', 'blue'))).toEqual([
    '#0 button: color: red → blue',
  ]);
  expect(lookChanged(button, look('a', '0 0 10 10', 'red'))).toEqual(['#0 a: button → a']);
});

test('an element more, less or no longer shown is a difference', () => {
  expect(lookChanged(button, { ...button, elements: [] })).toEqual(['1 elements → 0']);
  expect(lookChanged(button, { ...button, elements: [['button', '', -1]] })).toEqual([
    '#0 button: box 0 0 10 10 → none; color: red → –; top: 0px → –',
  ]);
});
