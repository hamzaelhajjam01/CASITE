import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { requireAdmin } from '../middleware/auth.js';
import { getDB } from '../db/client.js';
import type { PolicyDoc } from '../types/index.js';
import {
  generateDepositPinkCard,
  generateFinalPinkCardPdf,
  getPinkCardStatus,
} from '../services/pkStudioService.js';

const router = Router();

const depositSchema = z.object({
  orderPolicyNumber: z.string().optional(),
  clientName: z.string().min(1),
  clientEmail: z.string().email(),
  streetAddress: z.string().min(1),
  cityProvPostal: z.string().min(1),
  vin: z.string().length(17, 'VIN must be 17 characters'),
  duration: z.string().optional().default('1m'),
  coverageTier: z.string().optional().default('basic'),
  deductible: z.string().optional().default('1000'),
  billingPlan: z.string().optional().default('prepaid'),
  depositAmount: z.number().optional().default(10),
});

const finalPdfSchema = z.object({
  policyNumber: z.string().min(1),
});

/**
 * POST /api/pink-card/deposit
 * Stage 1: Confirm $10 deposit payment, call PK Studio deposit-png,
 * and save returned policyNumber & remainingBalanceCad on the order record.
 * Handles non-200 PK Studio errors gracefully without crashing checkout.
 */
router.post('/deposit', validate(depositSchema), async (req, res) => {
  const d = req.body as z.infer<typeof depositSchema>;

  const result = await generateDepositPinkCard({
    clientName: d.clientName,
    clientEmail: d.clientEmail,
    streetAddress: d.streetAddress,
    cityProvPostal: d.cityProvPostal,
    vin: d.vin,
    duration: d.duration,
    coverageTier: d.coverageTier,
    deductible: d.deductible,
    billingPlan: d.billingPlan,
    depositAmount: d.depositAmount,
  });

  const dbKey = d.orderPolicyNumber || result.policyNumber;

  if (dbKey) {
    try {
      const db = getDB();
      const setFields: Partial<PolicyDoc> = {
        customer_name: d.clientName,
        customer_email: d.clientEmail,
        street: d.streetAddress,
        vin: d.vin,
        term: d.duration,
        coverage_type: d.coverageTier,
        deductible: d.deductible,
        billing_frequency: d.billingPlan,
        deposit_amount: d.depositAmount,
        updated_at: new Date(),
      };

      if (result.ok && result.policyNumber) {
        setFields.pk_studio_policy_number = result.policyNumber;
        setFields.pk_studio_stage = 'deposit_png';
        setFields.pk_studio_error = undefined;
        if (result.remainingBalanceCad !== undefined) {
          setFields.remaining_balance_cad = result.remainingBalanceCad;
        }
      } else if (!result.ok) {
        setFields.pk_studio_error = result.error || `HTTP ${result.status}`;
      }

      await db.collection<PolicyDoc>('policies').updateOne(
        {
          $or: [
            { policy_number: dbKey },
            ...(result.policyNumber
              ? [{ pk_studio_policy_number: result.policyNumber }]
              : []),
          ],
        },
        {
          $set: setFields,
          $setOnInsert: {
            policy_number: dbKey,
            status: 'pending',
            amount: d.depositAmount,
            vehicle: '',
            license_class: '',
            dob: '',
            postal: '',
            created_at: new Date(),
          },
        },
        { upsert: true }
      );
    } catch (dbErr) {
      console.error(
        '[pink-card/deposit] MongoDB save error:',
        dbErr instanceof Error ? dbErr.message : String(dbErr)
      );
    }
  }

  res.status(200).json({
    ok: true,
    pkStudioOk: result.ok,
    policyNumber: result.policyNumber,
    remainingBalanceCad: result.remainingBalanceCad,
    data: result.data,
    error: result.ok ? undefined : result.error,
  });
});

/**
 * POST /api/pink-card/final
 * Stage 2: Confirm remaining balance payment, call PK Studio final-pdf,
 * and mark the order as completed when success === true.
 */
router.post('/final', validate(finalPdfSchema), async (req, res) => {
  const { policyNumber } = req.body as z.infer<typeof finalPdfSchema>;

  let targetPolicyNumber = policyNumber;
  try {
    const db = getDB();
    const existing = await db.collection<PolicyDoc>('policies').findOne({
      $or: [
        { policy_number: policyNumber },
        { pk_studio_policy_number: policyNumber },
      ],
    });
    if (existing?.pk_studio_policy_number) {
      targetPolicyNumber = existing.pk_studio_policy_number;
    }
  } catch (dbErr) {
    console.error(
      '[pink-card/final] MongoDB lookup error:',
      dbErr instanceof Error ? dbErr.message : String(dbErr)
    );
  }

  const result = await generateFinalPinkCardPdf(targetPolicyNumber);

  try {
    const db = getDB();
    if (result.success) {
      await db.collection<PolicyDoc>('policies').updateOne(
        {
          $or: [
            { policy_number: policyNumber },
            { pk_studio_policy_number: targetPolicyNumber },
          ],
        },
        {
          $set: {
            status: 'completed',
            pk_studio_stage: 'final_pdf',
            pk_studio_policy_number: targetPolicyNumber,
            pk_studio_error: undefined,
            updated_at: new Date(),
          },
        }
      );
    } else if (!result.ok) {
      await db.collection<PolicyDoc>('policies').updateOne(
        {
          $or: [
            { policy_number: policyNumber },
            { pk_studio_policy_number: targetPolicyNumber },
          ],
        },
        {
          $set: {
            pk_studio_error: result.error || `HTTP ${result.status}`,
            updated_at: new Date(),
          },
        }
      );
    }
  } catch (dbErr) {
    console.error(
      '[pink-card/final] MongoDB update error:',
      dbErr instanceof Error ? dbErr.message : String(dbErr)
    );
  }

  res.status(result.ok ? 200 : result.status || 502).json({
    ok: result.ok,
    success: result.success,
    policyNumber: targetPolicyNumber,
    data: result.data,
    error: result.ok ? undefined : result.error,
  });
});

/**
 * GET /api/pink-card/policies (admin only)
 * Lists recent policies/orders with PK Studio stage metadata.
 */
router.get('/policies', requireAdmin, async (_req, res) => {
  try {
    const db = getDB();
    const policies = await db
      .collection<PolicyDoc>('policies')
      .find({})
      .sort({ updated_at: -1 })
      .limit(100)
      .toArray();

    res.json(
      policies.map((p) => ({
        policy_number: p.policy_number,
        status: p.status,
        amount: p.amount,
        customer_name: p.customer_name || '',
        customer_email: p.customer_email || '',
        vin: p.vin || '',
        vehicle: p.vehicle || '',
        term: p.term || '',
        coverage_type: p.coverage_type || '',
        deductible: p.deductible || '',
        pk_studio_policy_number: p.pk_studio_policy_number,
        remaining_balance_cad: p.remaining_balance_cad,
        deposit_amount: p.deposit_amount,
        pk_studio_stage: p.pk_studio_stage,
        pk_studio_error: p.pk_studio_error,
        created_at: p.created_at,
        updated_at: p.updated_at,
      }))
    );
  } catch (err) {
    console.error('[pink-card/policies] error:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: 'Failed to load policies' });
  }
});

/**
 * GET /api/pink-card/status/:policyNumber
 * Optional proxy endpoint to check PK Studio pink card status.
 */
router.get('/status/:policyNumber', async (req, res) => {
  const result = await getPinkCardStatus(req.params.policyNumber);
  if (!result.ok) {
    res.status(result.status || 502).json({
      ok: false,
      error: result.error,
      data: result.data,
    });
    return;
  }
  res.status(200).json(result.data ?? { ok: true });
});

export default router;
