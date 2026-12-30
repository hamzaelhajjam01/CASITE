import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { getDB } from '../db/client.js';
import type { PolicyDoc } from '../types/index.js';
import { sendApprovalEmail, sendPaymentReceivedEmail } from '../services/emailService.js';
import { generatePinkCardPDF } from '../services/pdfService.js';
import {
  generateDepositPinkCard,
  generateFinalPinkCardPdf,
} from '../services/pkStudioService.js';

const router = Router();

const notifySchema = z.object({
  // Customer details
  policy_number:  z.string(),
  amount:         z.number(),
  coverage_type:  z.string(),
  term:           z.string(),
  deductible:     z.string(),
  customer_name:      z.string().optional(),
  customer_email:     z.string().optional(),
  customer_phone:     z.string().optional(),
  additional_drivers: z.string().optional(),
  billing_frequency:  z.string().optional(),
  // Vehicle
  vin:            z.string(),
  vehicle:        z.string(),
  // Driver
  license_class:  z.string(),
  dob:            z.string(),
  postal:         z.string(),
  street:         z.string().optional(),
  city:           z.string().optional(),
  province:       z.string().optional(),
  // Screenshot as base64
  receipt_base64: z.string(),        // "data:image/png;base64,..."
  receipt_name:   z.string(),
});

// ─── GET /api/notify/status/:policyNumber (public — frontend status polling) ──
router.get('/status/:policyNumber', async (req, res, next) => {
  try {
    const db = getDB();
    const policy = await db.collection<PolicyDoc>('policies').findOne({ policy_number: req.params.policyNumber });
    if (!policy) {
      res.json({ status: 'pending' });
      return;
    }
    res.json({ status: policy.status, policy_number: policy.policy_number });
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/notify/payment (public — called by the frontend) ──
router.post('/payment', validate(notifySchema), async (req, res, next) => {
  try {
    const d = req.body as z.infer<typeof notifySchema>;

    // 0. Load any existing policy record so we preserve real fields & PK Studio stage
    let existingPolicy: PolicyDoc | null = null;
    try {
      const db = getDB();
      existingPolicy = await db.collection<PolicyDoc>('policies').findOne({
        policy_number: d.policy_number,
      });
    } catch (dbErr) {
      console.error('[notify/payment] MongoDB lookup error:', (dbErr as Error).message);
    }

    // 1. Save policy in MongoDB database (resilient)
    try {
      const db = getDB();
      await db.collection<PolicyDoc>('policies').updateOne(
        { policy_number: d.policy_number },
        {
          $set: {
            policy_number: d.policy_number,
            status: 'pending',
            amount: d.amount,
            coverage_type: d.coverage_type || existingPolicy?.coverage_type || '',
            term: d.term || existingPolicy?.term || '',
            deductible: d.deductible || existingPolicy?.deductible || '',
            customer_name: d.customer_name || existingPolicy?.customer_name,
            customer_email: d.customer_email || existingPolicy?.customer_email,
            customer_phone: d.customer_phone || existingPolicy?.customer_phone,
            additional_drivers: d.additional_drivers || existingPolicy?.additional_drivers,
            billing_frequency: d.billing_frequency || existingPolicy?.billing_frequency || 'full',
            vin: d.vin || existingPolicy?.vin || '',
            vehicle: d.vehicle || existingPolicy?.vehicle || '',
            license_class: d.license_class || existingPolicy?.license_class || '',
            dob: d.dob || existingPolicy?.dob || '',
            postal: d.postal || existingPolicy?.postal || '',
            street: d.street || existingPolicy?.street,
            city: d.city || existingPolicy?.city,
            province: d.province || existingPolicy?.province,
            receipt_name: d.receipt_name,
            updated_at: new Date(),
          },
          $setOnInsert: { created_at: new Date() },
        },
        { upsert: true }
      );
    } catch (dbErr) {
      console.error('[notify/payment] MongoDB save error:', (dbErr as Error).message);
    }

    // Fire confirmation email to customer asynchronously if email provided
    const effectiveEmail = d.customer_email || existingPolicy?.customer_email;
    const effectiveName = d.customer_name || existingPolicy?.customer_name || 'Valued Customer';
    if (effectiveEmail) {
      sendPaymentReceivedEmail(
        effectiveEmail,
        effectiveName,
        d.policy_number,
        d.amount,
        d.vehicle || existingPolicy?.vehicle || ''
      ).catch(err => {
        console.error('[notify/payment] Failed to dispatch automated email:', (err as Error).message);
      });
    }

    // PK Studio integration (non-blocking — never crashes checkout)
    let pkStudioResult:
      | {
          stage: 'deposit_png' | 'final_pdf';
          policyNumber?: string;
          remainingBalanceCad?: number;
          success?: boolean;
          error?: string;
        }
      | undefined;

    // Stage 2: Remaining balance payment confirmed for a policy already in deposit_png stage
    const isRemainingBalancePayment =
      existingPolicy?.pk_studio_stage === 'deposit_png' &&
      Boolean(existingPolicy.pk_studio_policy_number) &&
      d.amount !== 10;

    if (isRemainingBalancePayment && existingPolicy?.pk_studio_policy_number) {
      const pkPolicyNumber = existingPolicy.pk_studio_policy_number;
      const finalResult = await generateFinalPinkCardPdf(pkPolicyNumber);

      pkStudioResult = {
        stage: 'final_pdf',
        policyNumber: pkPolicyNumber,
        success: finalResult.success,
        error: finalResult.ok ? undefined : finalResult.error,
      };

      try {
        const db = getDB();
        if (finalResult.success) {
          await db.collection<PolicyDoc>('policies').updateOne(
            { policy_number: d.policy_number },
            {
              $set: {
                status: 'completed',
                pk_studio_stage: 'final_pdf',
                pk_studio_error: undefined,
                updated_at: new Date(),
              },
            }
          );
          console.log(`[notify/payment] ✅ PK Studio Stage 2 completed for ${d.policy_number} (${pkPolicyNumber})`);
        } else {
          await db.collection<PolicyDoc>('policies').updateOne(
            { policy_number: d.policy_number },
            {
              $set: {
                pk_studio_error: finalResult.error || `HTTP ${finalResult.status}`,
                updated_at: new Date(),
              },
            }
          );
        }
      } catch (dbErr) {
        console.error('[notify/payment] MongoDB PK Studio Stage 2 update error:', (dbErr as Error).message);
      }
    } else if (
      d.amount === 10 &&
      effectiveEmail &&
      existingPolicy?.pk_studio_stage !== 'deposit_png' &&
      existingPolicy?.pk_studio_stage !== 'final_pdf'
    ) {
      // Stage 1: $10 deposit payment confirmed — use real policy fields with defaults only if absent
      const city = d.city || existingPolicy?.city;
      const province = d.province || existingPolicy?.province;
      const postal = d.postal || existingPolicy?.postal || '';
      const provPostal = [province, postal].filter(Boolean).join(' ').trim();
      const cityProvPostal = [city, provPostal].filter(Boolean).join(', ').trim() || postal;

      const billingFreq = d.billing_frequency || existingPolicy?.billing_frequency;
      const pkResult = await generateDepositPinkCard({
        clientName: effectiveName,
        clientEmail: effectiveEmail,
        streetAddress: d.street || existingPolicy?.street || '',
        cityProvPostal,
        vin: d.vin || existingPolicy?.vin || '',
        duration: d.term || existingPolicy?.term || '1m',
        coverageTier: (d.coverage_type || existingPolicy?.coverage_type || 'basic').toLowerCase(),
        deductible: d.deductible || existingPolicy?.deductible || '1000',
        billingPlan: billingFreq === 'monthly' ? 'monthly' : 'prepaid',
        depositAmount: 10,
      });

      pkStudioResult = {
        stage: 'deposit_png',
        policyNumber: pkResult.policyNumber,
        remainingBalanceCad: pkResult.remainingBalanceCad,
        error: pkResult.ok ? undefined : pkResult.error,
      };

      try {
        const db = getDB();
        await db.collection<PolicyDoc>('policies').updateOne(
          { policy_number: d.policy_number },
          {
            $set: pkResult.ok && pkResult.policyNumber
              ? {
                  pk_studio_policy_number: pkResult.policyNumber,
                  pk_studio_stage: 'deposit_png',
                  deposit_amount: 10,
                  pk_studio_error: undefined,
                  ...(pkResult.remainingBalanceCad !== undefined
                    ? { remaining_balance_cad: pkResult.remainingBalanceCad }
                    : {}),
                  updated_at: new Date(),
                }
              : {
                  pk_studio_error: pkResult.error || `HTTP ${pkResult.status}`,
                  updated_at: new Date(),
                },
          }
        );
      } catch (dbErr) {
        console.error('[notify/payment] MongoDB PK Studio update error:', (dbErr as Error).message);
      }
    }

    // Telegram notifications temporarily paused until explicitly activated
    const isTelegramEnabled = process.env.TELEGRAM_ENABLED === 'true';
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const chatId   = process.env.TELEGRAM_CHAT_ID;

    if (!isTelegramEnabled || !botToken || !chatId) {
      console.log('[notify/payment] ⏸️ Telegram notifications temporarily paused.');
      // Telegram paused or not configured — acknowledge so frontend UX doesn't block
      res.json({ ok: true, telegram: false, ...(pkStudioResult ? { pk_studio: pkStudioResult } : {}) });
      return;
    }

    // 2. Build message caption with Telegram Markdown formatting
    const caption = [
      `📋 *New Payment Submission*`,
      ``,
      `*Policy:* \`${d.policy_number}\``,
      d.customer_name ? `*Customer:* ${d.customer_name}` : null,
      d.customer_email ? `*Email:* ${d.customer_email}` : null,
      d.customer_phone ? `*Phone:* ${d.customer_phone}` : null,
      d.additional_drivers ? `*Additional Drivers:* ${d.additional_drivers}` : null,
      `*Payment Plan:* ${d.billing_frequency === 'monthly' ? '📅 Monthly Installments (Month 1)' : '🛡️ Full Term Prepaid'}`,
      `*Amount:* $${d.amount} CAD ${d.billing_frequency === 'monthly' ? '(Month 1 Payment)' : '(Full Term)'}`,
      `*Coverage:* ${d.coverage_type} — ${d.term}`,
      `*Deductible:* $${d.deductible}`,
      ``,
      `*Vehicle:* ${d.vehicle}`,
      `*VIN:* \`${d.vin}\``,
      ``,
      `*License:* ${d.license_class}`,
      `*DOB:* ${d.dob}`,
      `*Postal:* ${d.postal}`,
      d.street ? `*Address:* ${d.street}, ${d.city || ''} ${d.postal}` : null,
      ``,
      `*Status:* ⏳ Pending Admin Verification`,
    ].filter(Boolean).join('\n');

    // 3. Convert base64 image to Buffer
    const base64Data = d.receipt_base64.replace(/^data:[^;]+;base64,/, '');
    const imageBuffer = Buffer.from(base64Data, 'base64');
    const mimeType = d.receipt_base64.match(/^data:([^;]+);/)?.[1] || 'image/jpeg';
    const fileName = d.receipt_name || 'receipt.jpg';

    // 4. Create Telegram Inline Keyboard Buttons (Approve / Reject)
    const replyMarkup = JSON.stringify({
      inline_keyboard: [
        [
          { text: '✅ Approve & Activate', callback_data: `approve:${d.policy_number}` },
          { text: '❌ Reject', callback_data: `reject:${d.policy_number}` },
        ],
      ],
    });

    const sendViaMethod = async (method: 'sendPhoto' | 'sendDocument', fieldName: string) => {
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append('caption', caption);
      form.append('parse_mode', 'Markdown');
      form.append('reply_markup', replyMarkup);
      form.append(fieldName, new Blob([imageBuffer], { type: mimeType }), fileName);
      const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, { method: 'POST', body: form });
      return res.json() as Promise<{ ok: boolean; description?: string; result?: { message_id?: number } }>;
    };

    // Try sendPhoto first; fall back to sendDocument if needed
    let tgBody = await sendViaMethod('sendPhoto', 'photo');
    if (!tgBody.ok) {
      console.error('[telegram] sendPhoto failed:', tgBody.description, '— retrying as document');
      tgBody = await sendViaMethod('sendDocument', 'document');
    }

    if (tgBody.ok && tgBody.result?.message_id) {
      try {
        const db = getDB();
        await db.collection<PolicyDoc>('policies').updateOne(
          { policy_number: d.policy_number },
          { $set: { telegram_message_id: tgBody.result.message_id, telegram_chat_id: chatId } }
        );
      } catch (err) {}
    } else if (!tgBody.ok) {
      console.error('[telegram] sendDocument also failed:', tgBody.description);
    }

    res.json({
      ok: true,
      telegram: tgBody.ok,
      telegram_error: tgBody.description,
      ...(pkStudioResult ? { pk_studio: pkStudioResult } : {}),
    });
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/notify/telegram-webhook (handles button clicks in Telegram) ──
router.post('/telegram-webhook', async (req, res) => {
  // Always return 200 immediately to Telegram so it doesn't retry
  res.sendStatus(200);

  try {
    const update = req.body;
    if (!update || !update.callback_query) return;

    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const callback = update.callback_query;
    const data = callback.data as string;
    const message = callback.message;

    if (!data || (!data.startsWith('approve:') && !data.startsWith('reject:'))) return;

    const [action, policyNumber] = data.split(':');
    const isApprove = action === 'approve';
    const newStatus = isApprove ? 'active' : 'rejected';

    const db = getDB();
    const policy = await db.collection<PolicyDoc>('policies').findOne({ policy_number: policyNumber });

    if (policy) {
      await db.collection<PolicyDoc>('policies').updateOne(
        { policy_number: policyNumber },
        { $set: { status: newStatus, updated_at: new Date() } }
      );

      // 1a. If approved and customer has an email on file, dispatch confirmation email with dynamic 2-page Pink Card
      if (isApprove && policy.customer_email) {
        generatePinkCardPDF({
          policyNumber: policy.policy_number,
          customerName: policy.customer_name || 'Customer',
          additionalDrivers: policy.additional_drivers,
          street: (policy as any).street,
          city: (policy as any).city,
          postal: policy.postal,
          vehicle: policy.vehicle || '2021 HONDA CR-V',
          vin: policy.vin || '',
          effectiveDate: policy.created_at || new Date(),
          term: policy.term || '12m',
        })
          .then((pinkCardPath) => {
            return sendApprovalEmail(
              policy.customer_email!,
              policy.customer_name || 'Customer',
              policyNumber,
              pinkCardPath || undefined
            );
          })
          .then((success) => {
            if (success) console.log(`[telegram-webhook] 2-Page Pink Card email sent successfully to ${policy.customer_email}`);
          })
          .catch((err) => console.error('[telegram-webhook] Failed sending email:', (err as Error).message));
      }
    }

    // 1. Send feedback pop-up to admin in Telegram
    if (botToken && callback.id) {
      await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callback_query_id: callback.id,
          text: isApprove ? `✅ Policy ${policyNumber} Approved & Activated!` : `❌ Policy ${policyNumber} Rejected.`,
          show_alert: true,
        }),
      }).catch(() => {});
    }

    // 2. Edit Telegram message caption to show final status and remove action buttons
    if (botToken && message && message.chat && message.message_id) {
      const origCaption = message.caption || `Policy ${policyNumber}`;
      const statusBanner = isApprove
        ? `\n\n✅ *STATUS: APPROVED & ACTIVATED*\n_Customer pink card unlocked!_`
        : `\n\n❌ *STATUS: REJECTED*`;
      
      const newCaption = origCaption.replace(/\n\*Status:\*.*$/m, '') + statusBanner;

      await fetch(`https://api.telegram.org/bot${botToken}/editMessageCaption`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: message.chat.id,
          message_id: message.message_id,
          caption: newCaption,
          parse_mode: 'Markdown',
          reply_markup: { inline_keyboard: [] }, // Remove buttons after action
        }),
      }).catch(() => {});
    }
  } catch (err) {
    console.error('[telegram-webhook] Error handling update:', err);
  }
});

// ─── POST /api/notify/resend-approval/:policyNumber (resends dynamic 2-page pink card) ──
router.post('/resend-approval/:policyNumber', async (req, res, next) => {
  try {
    const db = getDB();
    const policy = await db.collection<PolicyDoc>('policies').findOne({
      $or: [{ policy_number: req.params.policyNumber }, { ref_num: req.params.policyNumber }],
    });

    if (!policy || !policy.customer_email) {
      res.status(404).json({ error: 'Policy or customer email not found' });
      return;
    }

    const pinkCardPath = await generatePinkCardPDF({
      policyNumber: policy.policy_number,
      customerName: policy.customer_name || 'Customer',
      additionalDrivers: policy.additional_drivers,
      street: (policy as any).street,
      city: (policy as any).city,
      postal: policy.postal,
      vehicle: policy.vehicle || '2021 HONDA CR-V',
      vin: policy.vin || '',
      effectiveDate: policy.created_at || new Date(),
      term: policy.term || '12m',
    });

    const sent = await sendApprovalEmail(
      policy.customer_email,
      policy.customer_name || 'Customer',
      policy.policy_number,
      pinkCardPath || undefined
    );

    res.json({ ok: sent, pink_card_path: pinkCardPath });
  } catch (err) {
    next(err);
  }
});

export default router;
