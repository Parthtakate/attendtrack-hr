/** For names that an admin or HR enters: English letters and the usual signs in names. */
export const ENGLISH_NAME = /^(?=.*\p{Script=Latin})[\p{Script=Latin}\p{Script=Inherited} .,'’()-]+$/u;

export const NO_ENGLISH_NAME = 'English name missing';

const LATIN_LETTER = /\p{Script=Latin}/u;
const OTHER_SCRIPT = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

/**
 * The name for payroll: the English name, or the original one when it is already in English
 * letters. Null when there is neither. Names are never converted, because the spelling
 * would only be a guess.
 */
export function payrollName(person: { name: string; englishName: string | null }): string | null {
  if (person.englishName) return person.englishName;
  const isEnglish = LATIN_LETTER.test(person.name) && !OTHER_SCRIPT.test(person.name);
  return isEnglish ? person.name : null;
}

export const payrollNameLabel = (person: { name: string; englishName: string | null }): string =>
  payrollName(person) ?? NO_ENGLISH_NAME;
