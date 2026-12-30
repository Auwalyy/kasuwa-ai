import {
  roleHasPermission,
  type ApiSuccess,
  type Permission,
  type PlatformRole,
} from '@kasuwa/shared-types';
import { objectIdSchema, type CountryCode } from '@kasuwa/validators';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { ZodType } from 'zod';
import type { AppContext } from '../context.js';
import { SAFE_METHODS } from '../middleware/origin-check.js';
import type { AuthContext, TenantContext } from '../middleware/request-types.js';
import { resolveSession } from '../modules/auth/session.service.js';
import { BusinessModel } from '../modules/businesses/business.model.js';
import { MembershipModel } from '../modules/memberships/membership.model.js';
import type { UserDocument } from '../modules/users/user.model.js';
import { deriveCsrfToken, safeEqual } from '../utils/crypto.js';
import { AppError, forbidden, notFound, unauthenticated } from '../utils/errors.js';

/** Staff sign in more often than others, because their account reaches all businesses. */
const PLATFORM_SESSION = 12 * 3_600_000;

type Method = 'get' | 'post' | 'patch' | 'delete';

export interface RouteDoc {
  method: Method;
  path: string;
  summary: string;
  access: 'public' | 'user' | `platform:${PlatformRole}` | Permission;
  body?: ZodType;
  query?: ZodType;
  status: number;
}

interface RouteOptions<B, Q> {
  summary: string;
  body?: ZodType<B>;
  query?: ZodType<Q>;
  status?: number;
  message?: string;
  before?: RequestHandler[];
}

interface Input<B, Q> {
  req: Request;
  res: Response;
  body: B;
  query: Q;
  /** Returns a validated ObjectId path parameter. Malformed IDs are reported as not found. */
  id: (name: string) => string;
}

type Handler<I> = (input: I) => Promise<unknown>;

function pathId(req: Request, name: string): string {
  const result = objectIdSchema.safeParse(req.params[name]);
  if (!result.success) throw notFound();
  return result.data;
}

/**
 * Registers routes together with their access rule, input schemas and API documentation.
 * There is no way to add a route without stating who may call it.
 */
export class ApiRouter {
  readonly router = Router();
  readonly docs: RouteDoc[] = [];

  constructor(private readonly ctx: AppContext) {}

  public_<B = undefined, Q = undefined>(
    method: Method,
    path: string,
    options: RouteOptions<B, Q>,
    handler: Handler<Input<B, Q>>,
  ) {
    this.add(method, path, 'public', options, handler);
  }

  /** Requires a session, and a CSRF token for state-changing methods. */
  user<B = undefined, Q = undefined>(
    method: Method,
    path: string,
    options: RouteOptions<B, Q>,
    handler: Handler<Input<B, Q> & { auth: AuthContext }>,
  ) {
    this.add(method, path, 'user', options, async (input) => {
      const auth = await this.authenticate(input.req);
      return handler({ ...input, auth });
    });
  }

  /** Requires membership of `:businessId` with the given permission. */
  tenant<B = undefined, Q = undefined>(
    method: Method,
    path: `/businesses/:businessId${string}`,
    permission: Permission,
    options: RouteOptions<B, Q>,
    handler: Handler<Input<B, Q> & { auth: AuthContext; tenant: TenantContext }>,
  ) {
    this.add(method, path, permission, options, async (input) => {
      const auth = await this.authenticate(input.req);
      const tenant = await this.authorize(auth, input.id('businessId'), permission);
      return handler({ ...input, auth, tenant });
    });
  }

  /** For people who work for KASUWA AI. `support` may be called by administrators as well. */
  platform<B = undefined, Q = undefined>(
    method: Method,
    path: `/platform/${string}`,
    role: PlatformRole,
    options: RouteOptions<B, Q>,
    handler: Handler<Input<B, Q> & { staff: UserDocument }>,
  ) {
    this.add(method, path, `platform:${role}`, options, async (input) => {
      const { user, signedInAt } = await this.authenticate(input.req);
      // Everyone else gets the same answer as for an address that does not exist.
      if (!user.platformRole) throw notFound();
      if (!user.twoFactorAt) {
        throw new AppError(
          403,
          'TWO_FACTOR_REQUIRED',
          'Turn on two-step sign-in to open the administration',
        );
      }
      if (role === 'admin' && user.platformRole !== 'admin') throw forbidden();
      if (Date.now() - signedInAt.getTime() > PLATFORM_SESSION) {
        throw forbidden('Sign out and in again to open the administration');
      }
      return handler({ ...input, staff: user });
    });
  }

  private async authenticate(req: Request): Promise<AuthContext> {
    const { env } = this.ctx;
    const auth = await resolveSession(env, req);
    if (!auth) throw unauthenticated();
    if (!SAFE_METHODS.has(req.method)) {
      const expected = deriveCsrfToken(env.SESSION_SECRET, auth.sessionToken);
      if (!safeEqual(req.get('x-csrf-token') ?? '', expected)) {
        throw new AppError(403, 'CSRF_FAILED', 'Your session changed. Refresh the page and retry.');
      }
    }
    return auth;
  }

  private async authorize(
    auth: AuthContext,
    businessId: string,
    permission: Permission,
  ): Promise<TenantContext> {
    const membership = await MembershipModel.findOne({ businessId, userId: auth.user._id }).lean();
    // Non-members get the same answer as for a business that does not exist.
    if (!membership) throw notFound('Business');
    if (!roleHasPermission(membership.role, permission)) throw forbidden();
    const business = await BusinessModel.findOne({ _id: businessId, suspendedAt: null })
      .select('country currency')
      .lean();
    if (!business) throw forbidden('This business is suspended');
    return {
      businessId: membership.businessId,
      membershipId: membership._id,
      role: membership.role,
      country: business.country as CountryCode,
      currency: business.currency,
    };
  }

  private add<B, Q>(
    method: Method,
    path: string,
    access: RouteDoc['access'],
    options: RouteOptions<B, Q>,
    handler: Handler<Input<B, Q>>,
  ) {
    const { summary, body, query, status = 200, message = 'OK', before = [] } = options;
    this.docs.push({
      method,
      path,
      summary,
      access,
      status,
      ...(body && { body }),
      ...(query && { query }),
    });

    this.router[method](path, ...before, async (req, res) => {
      // Getters: spreading `input` after the access checks is what triggers validation, so
      // authentication failures are reported before validation errors.
      const input = {
        req,
        res,
        id: (name: string) => pathId(req, name),
        get body() {
          return (body ? body.parse(req.body ?? {}) : undefined) as B;
        },
        get query() {
          return (query ? query.parse(req.query) : undefined) as Q;
        },
      };
      const data = await handler(input);
      // The handler has sent a file.
      if (res.headersSent) return;
      const payload: ApiSuccess<unknown> = { success: true, message, data: data ?? null };
      res.status(status).json(payload);
    });
  }
}
