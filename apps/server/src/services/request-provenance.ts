import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import {
  executionProfileForRequest,
  getExecutionProfile,
  type ExecutionProfile,
} from '../execution-profile.js';

export type RequestOrigin = 'embedded_loopback' | 'hosted_http';

export function isLoopbackAddress(addr: string): boolean {
  return addr === '127.0.0.1'
    || addr === '::1'
    || addr === '::ffff:127.0.0.1'
    || addr.startsWith('::ffff:127.')
    || addr.startsWith('127.');
}

export function firstForwardedAddress(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw || '').split(',')[0].trim();
}

export function isLoopbackRequest(req: Request): boolean {
  const addr = req.socket?.remoteAddress || '';
  if (!isLoopbackAddress(addr)) return false;
  const forwarded = firstForwardedAddress(req.headers['x-real-ip'])
    || firstForwardedAddress(req.headers['x-forwarded-for']);
  return !forwarded || isLoopbackAddress(forwarded);
}

export interface RequestProvenance {
  requestId: string;
  deploymentProfile: ExecutionProfile;
  origin: RequestOrigin;
  effectiveProfile: ExecutionProfile;
  userId?: string;
  authenticated: boolean;
}

const provenanceStorage = new AsyncLocalStorage<RequestProvenance>();

declare global {
  namespace Express {
    interface Request {
      provenance?: RequestProvenance;
    }
  }
}

/**
 * 由服务端在请求入口生成的来源证明。客户端提交的 origin / clientKind / profile
 * 一律不参与判定；effectiveProfile 只由部署形态与回环来源派生。
 */
export function buildRequestProvenance(req: Request): RequestProvenance {
  const deploymentProfile = getExecutionProfile();
  const loopback = isLoopbackRequest(req);
  const origin: RequestOrigin = deploymentProfile === 'local_desktop' && loopback
    ? 'embedded_loopback'
    : 'hosted_http';
  return {
    requestId: crypto.randomUUID(),
    deploymentProfile,
    origin,
    effectiveProfile: executionProfileForRequest(loopback),
    userId: req.user?.userId,
    authenticated: !!req.user,
  };
}

export function attachRequestProvenance(req: Request, res: Response, next: NextFunction): void {
  const provenance = buildRequestProvenance(req);
  req.provenance = provenance;
  res.setHeader('x-yz-request-id', provenance.requestId);
  res.setHeader('x-yz-request-origin', provenance.origin);
  res.setHeader('x-yz-execution-profile', provenance.effectiveProfile);
  provenanceStorage.run(provenance, next);
}

export function markRequestAuthenticated(req: Request): void {
  if (!req.provenance) req.provenance = buildRequestProvenance(req);
  req.provenance.userId = req.user?.userId;
  req.provenance.authenticated = !!req.user;
}

export function requestExecutionProfile(req: Request): ExecutionProfile {
  return req.provenance?.effectiveProfile
    || executionProfileForRequest(isLoopbackRequest(req));
}

export function currentRequestProvenance(): RequestProvenance | undefined {
  return provenanceStorage.getStore();
}

export function currentRequestExecutionProfile(): ExecutionProfile | undefined {
  return provenanceStorage.getStore()?.effectiveProfile;
}
