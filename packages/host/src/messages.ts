import type { ClientMessage, PairRequest } from '@kosher-bot/shared';
import { z } from 'zod';
import { PROFILE_ID } from './profile.js';

const fraction = z.number().min(0).max(1);
/** Line breaks become spaces: on the device a newline would press Enter. */
const typed = z
  .string()
  .max(2000)
  .transform((t) => t.replace(/\s+/g, ' ').trim())
  .refine((t) => t.length > 0);

const Input = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ui_tap'), frameId: z.uuid(), x: fraction, y: fraction }),
  z.strictObject({
    type: z.literal('ui_text'),
    target: z.enum(['chat', 'screen']),
    text: typed,
  }),
  z.strictObject({ type: z.literal('ui_choice'), choiceId: z.string().regex(/^[0-9a-f]{16}(-\d{1,3})?$/) }),
]);

const Message = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('auth'), token: z.string().min(20).max(100) }),
  z.strictObject({ type: z.literal('ping') }),
  z.strictObject({ type: z.literal('client_input'), input: Input }),
  z.strictObject({ type: z.literal('subscribe_stream'), enabled: z.boolean() }),
  z.strictObject({ type: z.literal('resume_stream') }),
  z.strictObject({ type: z.literal('lock_stream') }),
  z.strictObject({ type: z.literal('forget_device') }),
  z.strictObject({ type: z.literal('admin_pin'), pin: z.string().regex(/^\d{1,12}$/) }),
  z.strictObject({ type: z.literal('admin_lock') }),
  z.strictObject({ type: z.literal('admin_unlock_stream') }),
  z.strictObject({ type: z.literal('admin_refresh') }),
  z.strictObject({
    type: z.literal('blocklist_update'),
    entries: z.array(z.string().trim().min(2).max(60)).max(500),
  }),
  z.strictObject({ type: z.literal('revoke_device'), deviceId: z.string().regex(/^[0-9a-f]{16}$/) }),
  z.strictObject({ type: z.literal('select_profile'), profileId: z.string().regex(PROFILE_ID) }),
]);

const Pair = z.strictObject({
  code: z.string().regex(/^\d{6}$/),
  deviceName: z
    .string()
    .max(40)
    .transform((n) => n.replace(/[^\p{L}\p{N} .'-]/gu, '').trim() || 'iPhone'),
});

/** Anything malformed, oversized or carrying unknown fields is null. */
export function parseClientMessage(raw: string): ClientMessage | null {
  try {
    return Message.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function parsePairRequest(body: unknown): PairRequest | null {
  const r = Pair.safeParse(body);
  return r.success ? r.data : null;
}
