/**
 * Send one SMS. Twilio is used when the three TWILIO_* values are set.
 * Returns { ok, error }.
 */
async function sendSms(to, body, credentials) {
  const sid = credentials.accountSid || '';
  const token = credentials.authToken || '';
  const from = credentials.fromNumber || '';
  if (!sid || !token || !from) {
    return { ok: false, error: 'Twilio is not configured' };
  }

  const params = new URLSearchParams({
    To: to,
    From: from,
    Body: body,
  });
  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params,
    }
  );

  if (!res.ok) {
    const detail = await res.text();
    return { ok: false, error: `Twilio ${res.status}: ${detail.slice(0, 300)}` };
  }
  return { ok: true };
}

function digitsPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = `972${digits.slice(1)}`;
  if (digits.length < 11 || digits.length > 15) return '';
  return `+${digits}`;
}

/** Twilio WhatsApp addresses must be whatsapp:+E164. SMS numbers are not reused here. */
function whatsappAddress(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const phone = raw.toLowerCase().startsWith('whatsapp:')
    ? raw.slice('whatsapp:'.length)
    : raw;
  const e164 = digitsPhone(phone);
  return e164 ? `whatsapp:${e164}` : '';
}

/**
 * Send one WhatsApp message through Twilio's WhatsApp Business API.
 * Interactive buttons use ContentSid (an approved WhatsApp template).
 * A plain Body is still a WhatsApp message, not SMS.
 */
async function sendWhatsApp(to, payload, credentials) {
  const sid = credentials.accountSid || '';
  const token = credentials.authToken || '';
  const from = whatsappAddress(credentials.from || '');
  const dest = whatsappAddress(to);
  if (!sid || !token || !from || !dest) {
    return { ok: false, error: 'WhatsApp is not configured' };
  }

  const params = new URLSearchParams({
    To: dest,
    From: from,
  });
  const contentSid = String(payload?.contentSid || '').trim();
  if (contentSid) {
    params.set('ContentSid', contentSid);
    if (payload.contentVariables) {
      params.set('ContentVariables', JSON.stringify(payload.contentVariables));
    }
  } else {
    const body = String(payload?.body || '').trim();
    if (!body) return { ok: false, error: 'WhatsApp body is empty' };
    params.set('Body', body);
  }

  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params,
    }
  );

  const detail = await res.text();
  if (!res.ok) {
    return { ok: false, error: `Twilio WhatsApp ${res.status}: ${detail.slice(0, 300)}` };
  }
  let sidOut = '';
  try {
    sidOut = String(JSON.parse(detail).sid || '');
  } catch (e) {
    sidOut = '';
  }
  return { ok: true, sid: sidOut };
}

module.exports = { sendSms, sendWhatsApp, whatsappAddress };
