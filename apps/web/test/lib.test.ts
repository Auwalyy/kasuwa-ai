import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from '../src/lib/csv';
import { moneyToText, parseMoney } from '../src/lib/money';
import { safeNextPath } from '../src/lib/utils';

describe('money', () => {
  it.each([
    ['2500', 250_000],
    ['2,500.5', 250_050],
    ['₦1 500.05', 150_005],
    ['1.15', 115], // 1.15 * 100 is 114.99999999999999 in floating point
    ['0', 0],
    ['', null],
    ['-5', null],
    ['1.234', null],
    ['1e5', null],
    ['free', null],
  ])('reads %s as %s', (text, amount) => expect(parseMoney(text)).toBe(amount));

  it('survives editing unchanged', () => {
    for (const amount of [0, 5, 115, 150_050, 99_999_999_999]) {
      expect(parseMoney(moneyToText(amount))).toBe(amount);
    }
  });
});

describe('CSV', () => {
  it('reads quotes, commas, line breaks and Windows files', () => {
    const text = '\uFEFFName,Phone\r\n"Bello, Amina",0803\r\n\r\n"Say ""hi""\nthere",\r\n';
    expect(parseCsv(text)).toEqual([
      { name: 'Bello, Amina', phone: '0803' },
      { name: 'Say "hi"\nthere', phone: '' },
    ]);
  });

  it('neutralises formulas but keeps phone numbers', () => {
    const row = ['=HYPERLINK("x")', '+2348031234567', '-1+1', 'Ann, B'];
    expect(toCsv([row])).toBe(`"'=HYPERLINK(""x"")",+2348031234567,'-1+1,"Ann, B"`);
  });
});

it('follows only same-site redirects', () => {
  expect(safeNextPath('/dashboard/1')).toBe('/dashboard/1');
  for (const bad of [null, '', '//evil.example', '/\\evil.example', 'https://evil.example']) {
    expect(safeNextPath(bad)).toBe('/dashboard');
  }
});
