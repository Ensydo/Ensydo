import { expect, test } from 'vitest';
import { lookChanged, propsChanged, type Look } from './look-diff';

const look = (box: string, ...styles: string[]): Look => ({
  styles,
  elements: [['button', box, 0, -1, styles.length > 1 ? 1 : -1]],
});

test('the same screen has no differences, also when its styles are numbered otherwise', () => {
  expect(lookChanged(look('0 0 10 10', 'color:red;'), look('0 0 10 10', 'color:red;'))).toEqual([]);
  const after: Look = {
    styles: ['color:blue;', 'color:red;'],
    elements: [['button', '0 0 10 10', 1, -1, -1]],
  };
  expect(lookChanged(look('0 0 10 10', 'color:red;'), after)).toEqual([]);
});

test('names the box, the property, the pseudo element and the tag that changed', () => {
  expect(lookChanged(look('0 0 10 10', 'color:red;'), look('0 1 10 10', 'color:red;'))).toEqual([
    '#0 <button> box 0 0 10 10 → 0 1 10 10',
  ]);
  expect(
    lookChanged(look('0 0 1 1', 'top:0px;', 'top:1px;'), look('0 0 1 1', 'top:0px;', 'top:2px;')),
  ).toEqual(['#0 <button> ::after top: 1px → 2px']);
  const link: Look = { styles: ['top:0px;'], elements: [['a', '0 0 1 1', 0, -1, -1]] };
  expect(lookChanged(look('0 0 1 1', 'top:0px;'), link)).toEqual(['#0 <a> <button> → <a>']);
});

test('an element more or less is a difference', () => {
  expect(lookChanged(look('0 0 1 1', ''), { styles: [], elements: [] })).toEqual([
    '1 elements → 0',
  ]);
});

test('reads values that hold a colon or a semicolon', () => {
  const url = 'background-image:url("data:image/svg+xml;utf8,a:b");color:red;';
  expect(propsChanged(url, url.replace('red', 'blue'))).toEqual(['color: red → blue']);
});
