import { createHmac } from 'node:crypto';

export const PAYSTACK_KEY = 'sk_test_0123456789abcdef0123456789abcdef';
export const FLUTTERWAVE_KEY = 'FLWSECK_TEST-0123456789abcdef-X';
export const SIGNING_SECRET = 'whsec_0123456789abcdef0123456789abcdef';

interface Transaction {
  id: number;
  reference: string;
  /** In the unit of the provider: kobo at Paystack, naira at Flutterwave. */
  amount: number;
  currency: string;
  status: string;
  email: string;
}

/**
 * Stands in for Paystack and Flutterwave, with paths and answers from Paystack's published API
 * specification and Flutterwave's documentation and SDK.
 */
export class FakePay {
  keys = new Set([PAYSTACK_KEY, FLUTTERWAVE_KEY]);
  transactions: Transaction[] = [];
  requests: string[] = [];
  /** Makes the next requests fail: a status code, or `null` for a broken connection. */
  failures: (number | null)[] = [];
  /** What Paystack says about the mode of a payment. */
  domain = 'test';

  /** What the customer does on the payment page. */
  pay(change: Partial<Transaction> = {}, at = -1) {
    const transaction = this.transactions.at(at);
    if (!transaction) throw new Error('No payment page was opened');
    const status = transaction.reference.startsWith('flw:') ? 'successful' : 'success';
    return Object.assign(transaction, { status, ...change });
  }

  fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const isPaystack = url.hostname === 'api.paystack.co';
    const path = `${init.method ?? 'GET'} ${url.pathname}`;
    this.requests.push(path);
    const failure = this.failures.shift();
    if (failure === null) throw new TypeError('fetch failed');
    if (failure) return Response.json({ status: false, message: 'Down' }, { status: failure });
    const key = new Headers(init.headers).get('authorization')?.slice(7) ?? '';
    if (!this.keys.has(key)) {
      return Response.json(
        { status: isPaystack ? false : 'error', message: 'Invalid key' },
        { status: 401 },
      );
    }
    const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as Record<
      string,
      unknown
    >;
    return isPaystack ? this.paystack(path, body) : this.flutterwave(path, url, body);
  }) as typeof fetch;

  private add(reference: string, body: Record<string, unknown>, email: unknown) {
    const id = this.transactions.length + 1000;
    this.transactions.push({
      id,
      reference,
      amount: body.amount as number,
      currency: String(body.currency),
      status: 'pending',
      email: String(email),
    });
  }

  private paystack(path: string, body: Record<string, unknown>) {
    if (path === 'POST /transaction/initialize') {
      const reference = String(body.reference);
      this.add(reference, body, body.email);
      const authorization_url = `https://checkout.paystack.com/${reference}`;
      return Response.json({
        status: true,
        message: 'Authorization URL created',
        data: { authorization_url, access_code: 'x', reference },
      });
    }
    const reference = /^GET \/transaction\/verify\/(.+)$/.exec(path)?.[1];
    const found = this.transactions.find((t) => t.reference === reference);
    if (!found) {
      return Response.json({ status: false, message: 'Entity not found' }, { status: 404 });
    }
    return Response.json({
      status: true,
      message: 'Verification successful',
      data: { ...found, domain: this.domain, gateway_response: 'x', customer: {} },
    });
  }

  private flutterwave(path: string, url: URL, body: Record<string, unknown>) {
    if (path === 'POST /v3/payments') {
      const reference = `flw:${String(body.tx_ref)}`;
      this.add(reference, body, (body.customer as { email: string }).email);
      const link = `https://checkout.flutterwave.com/v3/hosted/pay/${String(body.tx_ref)}`;
      return Response.json({ status: 'success', message: 'Hosted Link', data: { link } });
    }
    const id = /^GET \/v3\/transactions\/(\d+)\/verify$/.exec(path)?.[1];
    const found = this.transactions.find((t) =>
      id ? t.id === Number(id) : t.reference === `flw:${url.searchParams.get('tx_ref')}`,
    );
    if (!found) {
      return Response.json(
        { status: 'error', message: 'No transaction was found for this id', data: null },
        { status: 400 },
      );
    }
    const { reference, ...rest } = found;
    return Response.json({
      status: 'success',
      message: 'Transaction fetched successfully',
      data: { ...rest, tx_ref: reference.slice(4), charged_amount: found.amount },
    });
  }
}

export const legacySignature = (body: string, key = PAYSTACK_KEY) => ({
  'X-Paystack-Signature': createHmac('sha512', key).update(body).digest('hex'),
});
export const signature = (
  body: string,
  secret = SIGNING_SECRET,
  time = Math.floor(Date.now() / 1000),
) => ({
  'Paystack-Signature': `t=${time},v1=whk_1:${createHmac('sha512', secret).update(`${time}.${body}`).digest('hex')}`,
});
