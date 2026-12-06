/**
 * Розмір файлу для людини: «3,2 ГБ», «850 МБ», «12 КБ». Основа 1024, як у Провіднику Windows (там теж «ГБ»);
 * одиниці й десятковий роздільник — за мовою.
 */
const KIB = 1024;
const MIB = KIB * 1024;
const GIB = MIB * 1024;

const UNITS = {
  uk: { locale: 'uk-UA', gb: 'ГБ', mb: 'МБ', kb: 'КБ' },
  en: { locale: 'en-US', gb: 'GB', mb: 'MB', kb: 'KB' },
} as const;

export function formatSize(bytes: number, language: 'uk' | 'en'): string {
  const u = UNITS[language];
  const value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  const number = (n: number, digits: number) => new Intl.NumberFormat(u.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  if (value >= GIB) return `${number(value / GIB, 1)} ${u.gb}`;
  if (value >= MIB) return `${number(Math.round(value / MIB), 0)} ${u.mb}`;
  return `${number(Math.round(value / KIB), 0)} ${u.kb}`;
}
