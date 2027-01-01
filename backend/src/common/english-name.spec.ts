import { ENGLISH_NAME, payrollName, payrollNameLabel } from './english-name';

describe('payrollName', () => {
  it.each([
    ['राहुल शर्मा', 'Rahul Sharma', 'Rahul Sharma'],
    ['अमित कुमार', 'Amit Kumar', 'Amit Kumar'],
    ['प्रिया सिंह', 'Priya Singh', 'Priya Singh'],
    ['Priya', 'Priya Singh', 'Priya Singh'],
    ['Zoë D’Souza-Nuñez Jr.', null, 'Zoë D’Souza-Nuñez Jr.'],
    // Never guessed, not even partly.
    ['राहुल शर्मा', null, null],
    ['Rahul शर्मा', null, null],
    ['ரவி', null, null],
    ['??? ????', null, null],
  ])('%s with the English name %s is %s', (name, englishName, expected) => {
    expect(payrollName({ name, englishName })).toBe(expected);
    expect(payrollNameLabel({ name, englishName })).toBe(expected ?? 'English name missing');
  });

  it('accepts only English letters as the English name', () => {
    for (const name of ['Rahul Sharma', "Mary-Ann D'Souza", 'S. K. Rao', 'Zoë']) {
      expect(name).toMatch(ENGLISH_NAME);
    }
    for (const name of ['राहुल', 'Rahul शर्मा', '???', 'Rahul ?', '', '...', 'Rahul 2']) {
      expect(name).not.toMatch(ENGLISH_NAME);
    }
  });
});
