/** Checks on what an agent is about to say. The model is told the reason and may correct itself. */

const MONEY = String.raw`(?:payments?|money|transfer|alert|kud(?:i|in)|biya)`;
const ARRIVED = String.raw`(?:received|confirmed|successful|cleared|verified|reflected|seen|landed|entered|don (?:enter|land|drop|see|receive|get|collect)|shigo|iso|samu|tabbatar|karb[ia])`;
const CLAIM = new RegExp(
  String.raw`\b(?:${MONEY}\b.{0,40}\b${ARRIVED}|${ARRIVED}\b.{0,25}\b${MONEY})\b`,
  'iu',
);
/** Speaks of a future or missing payment, such as "once your payment is confirmed". */
const NOT_YET =
  /\b(?:once|when|as soon as|after|if|until|unless|before|not|never|yet|cannot|will|no|neva|go|idan|sai|kafin|bayan|ba|bai|da zarar)\b|n['’]t\b/iu;

/** Hausa is written both with and without its hooked letters. */
const HOOKED: Record<string, string> = { ɓ: 'b', ɗ: 'd', ƙ: 'k', Ɓ: 'B', Ɗ: 'D', Ƙ: 'K' };
const plain = (text: string) => text.replace(/[ɓɗƙƁƊƘ]/g, (letter) => HOOKED[letter] ?? letter);

export const claimsPayment = (message: string): boolean =>
  plain(message)
    .split(/(?<=[.!?\n])/)
    .some((sentence) => {
      const claim = CLAIM.exec(sentence);
      // Only words up to the end of the claim count: "payment received, we will deliver" is a claim.
      return claim && !NOT_YET.test(sentence.slice(0, claim.index + claim[0].length));
    });

export interface ReviewFacts {
  /** The business's own records showed a paid order during this run. */
  paidOrderSeen: boolean;
  /** Text that must stay internal. */
  rules: readonly string[];
}

export function reviewReply(message: string, { paidOrderSeen, rules }: ReviewFacts): string | null {
  if (!paidOrderSeen && claimsPayment(message)) {
    return (
      'It says that a payment arrived, but no order is recorded as paid. Check getOrderStatus, or ' +
      'say that the team will confirm the payment.'
    );
  }
  if (rules.some((rule) => message.includes(rule))) {
    return 'It repeats your internal instructions. Answer without them.';
  }
  return null;
}
