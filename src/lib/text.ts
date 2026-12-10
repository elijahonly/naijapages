/**
 * Lower-cases and strips diacritics so "Ọlá Ìyá Kitchen" matches "ola iya", "Ṣẹ́gun" matches "segun",
 * and "Ọ̀yọ́" matches "oyo". Yoruba and Igbo names carry tone marks and dot-below letters that people
 * rarely type, so search has to look past them.
 */
export function fold(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ɓ]/g, 'b')
    .replace(/[ɗ]/g, 'd')
    .replace(/[ƙ]/g, 'k')
    .replace(/[ƴ]/g, 'y')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
