import type { RequestHandler } from 'express';
import { sendProblem } from '@utils/problem';

/** Lets through whoever has one of these realm roles; anyone else gets a 403 saying why. */
export const metRol =
  (rollen: readonly string[], detail: string): RequestHandler =>
  (req, res, next) => {
    if (req.user?.roles?.some((r) => rollen.includes(r))) return next();
    sendProblem(res, req, { status: 403, code: 'FORBIDDEN', detail });
  };
