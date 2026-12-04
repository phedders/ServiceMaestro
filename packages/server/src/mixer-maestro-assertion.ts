import { createHmac, randomUUID } from "node:crypto";
import {
  MIXER_MAESTRO_AUDIENCE,
  MIXER_MAESTRO_ISSUER,
  type MixerMaestroGrants,
  type PublicUser,
} from "@sm/shared";
import { MIXER_MAESTRO_SECRET, MIXER_MAESTRO_TTL_SECONDS } from "./config.js";

export interface MixerMaestroAssertion {
  token: string;
  expiresAt: string;
}

interface MixerMaestroClaims {
  iss: string;
  aud: string;
  sub: string;
  username: string;
  iat: number;
  exp: number;
  jti: string;
  mixerMaestro: MixerMaestroGrants;
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

export function mixerMaestroAssertionClaims(
  user: PublicUser,
  now = Math.floor(Date.now() / 1000),
): MixerMaestroClaims {
  return {
    iss: MIXER_MAESTRO_ISSUER,
    aud: MIXER_MAESTRO_AUDIENCE,
    sub: user.id,
    username: user.username,
    iat: now,
    exp: now + MIXER_MAESTRO_TTL_SECONDS,
    jti: randomUUID(),
    mixerMaestro: user.mixerMaestro,
  };
}

export function createMixerMaestroAssertion(user: PublicUser): MixerMaestroAssertion {
  if (!MIXER_MAESTRO_SECRET) {
    throw new Error("Mixer Maestro assertions are not configured");
  }
  const claims = mixerMaestroAssertionClaims(user);
  const header = { alg: "HS256", typ: "JWT" };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signature = createHmac("sha256", MIXER_MAESTRO_SECRET)
    .update(unsigned)
    .digest("base64url");
  return {
    token: `${unsigned}.${signature}`,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
  };
}
