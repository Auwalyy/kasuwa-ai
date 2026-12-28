import { COUNTRIES, type CountryCode } from '@kasuwa/validators';

/**
 * Converts a phone number to international format (+2348031234567), so that the same person is
 * recognised however the number was typed. Returns null if it cannot be a phone number.
 */
export function normalizePhone(input: string, country: CountryCode): string | null {
  const { dialCode } = COUNTRIES[country];
  let digits = input.replace(/[\s().-]/g, '');
  if (digits.startsWith('00')) digits = `+${digits.slice(2)}`;
  if (digits.startsWith('+')) {
    // "+234 (0)803..." is a common way to write a number, but the 0 is not part of it.
    digits = digits.slice(1).replace(new RegExp(`^${dialCode}0`), dialCode);
  } else if (digits.startsWith('0')) digits = dialCode + digits.slice(1);
  else if (!digits.startsWith(dialCode)) digits = dialCode + digits;
  return /^[1-9]\d{8,14}$/.test(digits) ? `+${digits}` : null;
}
