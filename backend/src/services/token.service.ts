import { randomUUID } from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import type { Db } from '../config/database.js';
import { env } from '../config/env.js';
import { refreshTokenRepository } from '../repositories/token.repository.js';
import type { RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { durationToMs, sha256 } from '../utils/crypto.js';

const ACCESS_AUDIENCE = 'access';
const REFRESH_AUDIENCE = 'refresh';
const ALGORITHM = 'HS256';

export interface AccessTokenPayload {
  sub: string;
  role: string;
  ver: number; // users.tokenVersion at issue time
  iat: number;
  exp: number;
}

export interface RefreshTokenPayload {
  sub: string;
  fid: string; // token family
  jti: string; // refresh_tokens.id
  iat: number;
  exp: number;
}

export interface TokenSubject {
  id: string;
  roleName: string;
  tokenVersion: number;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresIn: number; // seconds
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

function isPayload(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export const tokenService = {
  accessTokenTtlSeconds: Math.floor(durationToMs(env.JWT_ACCESS_EXPIRES_IN) / 1000),
  refreshTokenTtlMs: durationToMs(env.JWT_REFRESH_EXPIRES_IN),

  signAccessToken(user: TokenSubject): string {
    const options: SignOptions = {
      algorithm: ALGORITHM,
      expiresIn: tokenService.accessTokenTtlSeconds,
      issuer: env.JWT_ISSUER,
      audience: ACCESS_AUDIENCE,
      subject: user.id,
    };
    return jwt.sign(
      { role: user.roleName, ver: user.tokenVersion },
      env.JWT_ACCESS_SECRET,
      options,
    );
  },

  verifyAccessToken(token: string): AccessTokenPayload {
    try {
      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
        algorithms: [ALGORITHM],
        issuer: env.JWT_ISSUER,
        audience: ACCESS_AUDIENCE,
      });
      if (
        !isPayload(decoded) ||
        typeof decoded.sub !== 'string' ||
        typeof decoded.ver !== 'number'
      ) {
        throw new Error('bad payload');
      }
      return decoded as unknown as AccessTokenPayload;
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        throw new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired');
      }
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token');
    }
  },

  verifyRefreshToken(token: string): RefreshTokenPayload {
    try {
      const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, {
        algorithms: [ALGORITHM],
        issuer: env.JWT_ISSUER,
        audience: REFRESH_AUDIENCE,
      });
      if (
        !isPayload(decoded) ||
        typeof decoded.sub !== 'string' ||
        typeof decoded.fid !== 'string' ||
        typeof decoded.jti !== 'string'
      ) {
        throw new Error('bad payload');
      }
      return decoded as unknown as RefreshTokenPayload;
    } catch {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token');
    }
  },

  /**
   * Issues a refresh token (JWT) and persists only its SHA-256 hash, so a
   * database leak does not expose usable tokens.
   */
  async issueRefreshToken(
    db: Db,
    userId: string,
    familyId: string,
    ctx: RequestContext,
    tokenId: string = randomUUID(),
  ): Promise<{ token: string; expiresAt: Date }> {
    const expiresAt = new Date(Date.now() + tokenService.refreshTokenTtlMs);
    const token = jwt.sign({ fid: familyId }, env.JWT_REFRESH_SECRET, {
      algorithm: ALGORITHM,
      expiresIn: Math.floor(tokenService.refreshTokenTtlMs / 1000),
      issuer: env.JWT_ISSUER,
      audience: REFRESH_AUDIENCE,
      subject: userId,
      jwtid: tokenId,
    });
    await refreshTokenRepository.create(
      {
        id: tokenId,
        userId,
        tokenHash: sha256(token),
        familyId,
        expiresAt,
        createdByIp: ctx.ipAddress,
        userAgent: ctx.userAgent,
      },
      db,
    );
    return { token, expiresAt };
  },

  async issueTokens(
    db: Db,
    user: TokenSubject,
    ctx: RequestContext,
    familyId: string = randomUUID(),
    tokenId?: string,
  ): Promise<IssuedTokens> {
    const refresh = await tokenService.issueRefreshToken(db, user.id, familyId, ctx, tokenId);
    return {
      accessToken: tokenService.signAccessToken(user),
      accessTokenExpiresIn: tokenService.accessTokenTtlSeconds,
      refreshToken: refresh.token,
      refreshTokenExpiresAt: refresh.expiresAt,
    };
  },
};
