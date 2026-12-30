export interface DepositPinkCardRequest {
  clientName: string;
  clientEmail: string;
  streetAddress: string;
  cityProvPostal: string;
  vin: string;
  duration?: string;
  coverageTier?: string;
  deductible?: string;
  billingPlan?: string;
  depositAmount?: number;
}

export interface DepositPinkCardResponse {
  ok: boolean;
  status: number;
  policyNumber?: string;
  remainingBalanceCad?: number;
  data?: Record<string, unknown>;
  error?: string;
}

export interface FinalPinkCardResponse {
  ok: boolean;
  status: number;
  success: boolean;
  data?: Record<string, unknown>;
  error?: string;
}

export interface PinkCardStatusResponse {
  ok: boolean;
  status: number;
  data?: Record<string, unknown>;
  error?: string;
}

function getPkStudioConfig(): { baseUrl: string; apiKey: string } | null {
  const rawUrl = process.env.PK_STUDIO_URL?.trim();
  const apiKey = process.env.PK_STUDIO_API_KEY?.trim();

  if (!rawUrl || !apiKey) {
    return null;
  }

  return {
    baseUrl: rawUrl.replace(/\/+$/, ''),
    apiKey,
  };
}

function buildHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Stage 1: Generate deposit Pink Card PNG when a $10 deposit payment is confirmed.
 * Gracefully handles non-200 responses and network errors without throwing.
 */
export async function generateDepositPinkCard(
  payload: DepositPinkCardRequest
): Promise<DepositPinkCardResponse> {
  const config = getPkStudioConfig();
  if (!config) {
    console.warn('[pkStudio] Missing PK_STUDIO_URL or PK_STUDIO_API_KEY — skipping deposit-png call');
    return {
      ok: false,
      status: 0,
      error: 'PK Studio is not configured (missing PK_STUDIO_URL or PK_STUDIO_API_KEY)',
    };
  }

  const body = {
    clientName: payload.clientName,
    clientEmail: payload.clientEmail,
    streetAddress: payload.streetAddress,
    cityProvPostal: payload.cityProvPostal,
    vin: payload.vin,
    duration: payload.duration ?? '1m',
    coverageTier: payload.coverageTier ?? 'basic',
    deductible: payload.deductible ?? '1000',
    billingPlan: payload.billingPlan ?? 'prepaid',
    depositAmount: payload.depositAmount ?? 10,
  };

  try {
    const res = await fetch(`${config.baseUrl}/api/v1/pink-card/deposit-png`, {
      method: 'POST',
      headers: buildHeaders(config.apiKey),
      body: JSON.stringify(body),
    });

    const data = await parseJsonSafe(res);

    if (!res.ok) {
      const errorMsg =
        (typeof data?.error === 'string' && data.error) ||
        (typeof data?.message === 'string' && data.message) ||
        `PK Studio deposit-png returned HTTP ${res.status}`;
      console.error(`[pkStudio] deposit-png failed (${res.status}):`, errorMsg);
      return {
        ok: false,
        status: res.status,
        data: data ?? undefined,
        error: errorMsg,
      };
    }

    const policyNumber =
      typeof data?.policyNumber === 'string' ? data.policyNumber : undefined;
    const remainingBalanceCad =
      typeof data?.remainingBalanceCad === 'number'
        ? data.remainingBalanceCad
        : undefined;

    console.log(
      `[pkStudio] deposit-png succeeded (${res.status})` +
        (policyNumber ? ` — policyNumber: ${policyNumber}` : '')
    );

    return {
      ok: true,
      status: res.status,
      policyNumber,
      remainingBalanceCad,
      data: data ?? undefined,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error('[pkStudio] deposit-png request error:', errorMsg);
    return {
      ok: false,
      status: 0,
      error: errorMsg,
    };
  }
}

/**
 * Stage 2: Generate final Pink Card PDF when the remaining balance payment is confirmed.
 * Gracefully handles non-200 responses and network errors without throwing.
 */
export async function generateFinalPinkCardPdf(
  policyNumber: string
): Promise<FinalPinkCardResponse> {
  const config = getPkStudioConfig();
  if (!config) {
    console.warn('[pkStudio] Missing PK_STUDIO_URL or PK_STUDIO_API_KEY — skipping final-pdf call');
    return {
      ok: false,
      status: 0,
      success: false,
      error: 'PK Studio is not configured (missing PK_STUDIO_URL or PK_STUDIO_API_KEY)',
    };
  }

  try {
    const res = await fetch(`${config.baseUrl}/api/v1/pink-card/final-pdf`, {
      method: 'POST',
      headers: buildHeaders(config.apiKey),
      body: JSON.stringify({ policyNumber }),
    });

    const data = await parseJsonSafe(res);

    if (!res.ok) {
      const errorMsg =
        (typeof data?.error === 'string' && data.error) ||
        (typeof data?.message === 'string' && data.message) ||
        `PK Studio final-pdf returned HTTP ${res.status}`;
      console.error(`[pkStudio] final-pdf failed (${res.status}):`, errorMsg);
      return {
        ok: false,
        status: res.status,
        success: false,
        data: data ?? undefined,
        error: errorMsg,
      };
    }

    const success = data?.success === true;
    console.log(
      `[pkStudio] final-pdf responded (${res.status}) for ${policyNumber} — success: ${success}`
    );

    return {
      ok: true,
      status: res.status,
      success,
      data: data ?? undefined,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error('[pkStudio] final-pdf request error:', errorMsg);
    return {
      ok: false,
      status: 0,
      success: false,
      error: errorMsg,
    };
  }
}

/**
 * Optional: Check Pink Card generation status in PK Studio.
 */
export async function getPinkCardStatus(
  policyNumber: string
): Promise<PinkCardStatusResponse> {
  const config = getPkStudioConfig();
  if (!config) {
    return {
      ok: false,
      status: 0,
      error: 'PK Studio is not configured (missing PK_STUDIO_URL or PK_STUDIO_API_KEY)',
    };
  }

  try {
    const res = await fetch(
      `${config.baseUrl}/api/v1/pink-card/status/${encodeURIComponent(policyNumber)}`,
      {
        method: 'GET',
        headers: buildHeaders(config.apiKey),
      }
    );

    const data = await parseJsonSafe(res);

    if (!res.ok) {
      const errorMsg =
        (typeof data?.error === 'string' && data.error) ||
        (typeof data?.message === 'string' && data.message) ||
        `PK Studio status returned HTTP ${res.status}`;
      return {
        ok: false,
        status: res.status,
        data: data ?? undefined,
        error: errorMsg,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: data ?? undefined,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error('[pkStudio] status request error:', errorMsg);
    return {
      ok: false,
      status: 0,
      error: errorMsg,
    };
  }
}
