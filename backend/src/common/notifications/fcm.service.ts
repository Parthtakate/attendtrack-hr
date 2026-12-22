import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

@Injectable()
export class FcmService {
  private readonly logger = new Logger(FcmService.name);
  private readonly projectId?: string;
  private readonly clientEmail?: string;
  private readonly privateKey?: string;
  private cachedToken?: string;
  private tokenExpiresAtMs = 0;

  constructor(private readonly configService: ConfigService) {
    this.projectId = this.configService.get<string>('FCM_PROJECT_ID');
    this.clientEmail = this.configService.get<string>('FCM_CLIENT_EMAIL');
    this.privateKey = this.configService
      .get<string>('FCM_PRIVATE_KEY')
      ?.replace(/\\n/g, '\n');

    if (!this.projectId || !this.clientEmail || !this.privateKey) {
      this.logger.warn(
        'FCM service-account credentials not fully configured; push notifications will be logged only.',
      );
    }
  }

  private async getAccessToken(): Promise<string> {
    const nowMs = Date.now();
    if (this.cachedToken && nowMs < this.tokenExpiresAtMs - 300_000) {
      return this.cachedToken;
    }

    const nowSec = Math.floor(nowMs / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claimSet = Buffer.from(
      JSON.stringify({
        iss: this.clientEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: nowSec,
        exp: nowSec + 3600,
      }),
    ).toString('base64url');

    const unsignedJwt = `${header}.${claimSet}`;
    const signature = crypto
      .createSign('RSA-SHA256')
      .update(unsignedJwt)
      .sign(this.privateKey!, 'base64url');

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsignedJwt}.${signature}`,
      }),
    });

    if (!res.ok) {
      throw new Error(`OAuth2 token exchange failed: HTTP ${res.status}`);
    }

    const json = (await res.json()) as { access_token: string; expires_in?: number };
    this.cachedToken = json.access_token;
    this.tokenExpiresAtMs = nowMs + (json.expires_in ?? 3600) * 1000;
    return this.cachedToken;
  }

  async sendToTokens(
    tokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    const validTokens = tokens.filter((t) => t && t.trim().length > 0);
    if (validTokens.length === 0) return;

    if (!this.projectId || !this.clientEmail || !this.privateKey) {
      this.logger.log(`[FCM Mock] title="${title}" body="${body}" recipients=${validTokens.length}`);
      return;
    }

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const accessToken = await this.getAccessToken();
        for (const token of validTokens) {
          const res = await fetch(
            `https://fcm.googleapis.com/v1/projects/${this.projectId}/messages:send`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
              },
              body: JSON.stringify({
                message: {
                  token,
                  notification: { title, body },
                  data: data ?? {},
                },
              }),
            },
          );
          if (res.status === 401) {
            this.cachedToken = undefined;
            throw new Error('FCM OAuth token expired');
          }
          if (!res.ok && res.status !== 404 && res.status !== 400) {
            throw new Error(`FCM HTTP ${res.status}`);
          }
        }
        return;
      } catch (err) {
        if (attempt === 2) {
          this.logger.error(
            'FCM delivery failed after retry',
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }
  }
}
