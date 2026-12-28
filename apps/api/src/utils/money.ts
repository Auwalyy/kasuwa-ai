/** For text, such as "NGN 15,000". Amounts are stored in the minor unit. */
export const money = (amount: number, currency: string) =>
  `${currency} ${(amount / 100).toLocaleString('en-NG')}`;
