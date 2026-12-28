import { randomUUID } from 'node:crypto';

export const TOKEN = 'EAA-test-token-that-is-long-enough';
export const APP_SECRET = '0123456789abcdef0123456789abcdef';
export const WABA = '100200300400500';
export const NUMBER = '900800700600500';

interface Sent {
  to?: string;
  recipient?: string;
  type: string;
  text?: { body: string };
  template?: { name: string; language: { code: string }; components?: unknown };
}

const body = (text: string) => ({ type: 'BODY', text });
const template = (name: string, components: object[], more: object = {}) => ({
  name,
  language: 'en',
  status: 'APPROVED',
  category: 'UTILITY',
  components,
  ...more,
});

/** Stands in for Meta's Graph API, with the paths and answers from its documentation. */
export class FakeGraph {
  constructor(
    public token = TOKEN,
    private readonly number = NUMBER,
  ) {
    this.numbers = [number];
  }

  sent: Sent[] = [];
  requests: string[] = [];
  /** Meta's error codes for the next requests that send a message. `null` breaks the connection. */
  failures: (number | null)[] = [];
  numberStatus = 'CONNECTED';
  /** The numbers of the account. */
  numbers: string[];
  /** Runs before Meta answers a request to send. */
  beforeAnswer: ((id: string) => Promise<unknown>) | null = null;
  mediaUrl = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1';
  media = Buffer.from('file content');
  templates: object[] = [
    template('order_ready', [body('Hello {{1}}, your order {{2}} is ready.')]),
    template('named', [body('Hello {{first_name}}.'), { type: 'FOOTER', text: 'Kano Textiles' }]),
    template('sale', [body('Everything is cheaper today!')], { category: 'MARKETING' }),
    template('waiting', [body('Not approved yet.')], { status: 'PENDING' }),
    template('picture', [{ type: 'HEADER', format: 'IMAGE' }, body('See the picture.')]),
    template('link', [
      body('Track it.'),
      { type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://a.example/{{1}}' }] },
    ]),
  ];

  fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    if (new Headers(init.headers).get('authorization') !== `Bearer ${this.token}`) {
      return this.error(190, 401);
    }
    if (url.hostname !== 'graph.facebook.com') return new Response(this.media);
    const [version, id, edge] = url.pathname.slice(1).split('/');
    const path = `${method} ${[id, edge].filter(Boolean).join('/')}`;
    this.requests.push(path);
    if (!/^v\d+\.\d$/.test(version ?? '')) return this.error(2500, 400);
    switch (path) {
      case `GET ${this.number}`:
        return Response.json({
          id: this.number,
          display_phone_number: '+234 803 000 0000',
          verified_name: 'Kano Textiles',
          quality_rating: 'GREEN',
          status: this.numberStatus,
        });
      case `GET ${WABA}/phone_numbers`:
        return Response.json({ data: this.numbers.map((id) => ({ id })) });
      case `POST ${WABA}/subscribed_apps`:
      case `DELETE ${WABA}/subscribed_apps`:
      case `POST ${this.number}/register`:
        if (edge === 'register') this.numberStatus = 'CONNECTED';
        return Response.json({ success: true });
      case `GET ${WABA}/message_templates`:
        return Response.json({ data: this.templates });
      case `POST ${this.number}/messages`: {
        const failure = this.failures.shift();
        if (failure === null) throw new TypeError('fetch failed');
        if (failure !== undefined) return this.error(failure, 400);
        const messageId = `wamid.${randomUUID()}`;
        this.sent.push(JSON.parse(init.body as string) as Sent);
        await this.beforeAnswer?.(messageId);
        return Response.json({ messaging_product: 'whatsapp', messages: [{ id: messageId }] });
      }
      case 'GET 555':
        return Response.json({ url: this.mediaUrl, file_size: this.media.length });
      default:
        return this.error(100, 400);
    }
  }) as typeof fetch;

  private error(code: number, status: number) {
    return Response.json(
      { error: { message: 'Refused', type: 'OAuthException', code } },
      { status },
    );
  }
}

/** A request of Meta with one kind of content. */
export const webhook = (value: object, waba = WABA, number = NUMBER) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: waba,
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '2348030000000', phone_number_id: number },
            ...value,
          },
        },
      ],
    },
  ],
});
export const USER = 'NG.13491208655302741918';
export const PHONE = '2348031234567';
export const incoming = (message: object, contact: object = { wa_id: PHONE }) => {
  const from = 'wa_id' in contact ? { from: contact.wa_id } : {};
  return webhook({
    contacts: [{ profile: { name: 'Zainab Musa' }, user_id: USER, ...contact }],
    messages: [
      {
        ...from,
        from_user_id: USER,
        id: `wamid.${randomUUID()}`,
        timestamp: String(Math.floor(Date.now() / 1000)),
        ...message,
      },
    ],
  });
};
export const textMessage = (body: string, more: object = {}, contact?: object) =>
  incoming({ type: 'text', text: { body }, ...more }, contact);
